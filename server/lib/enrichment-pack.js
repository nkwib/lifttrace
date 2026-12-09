import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import db from '../db.js';
import { logger } from '../logger.js';
import { foldText } from './search-text.js';

const schema = 'lifttrace-enrichment-review/1';
const key = r => JSON.stringify([r.source,String(r.external_id)]);
const adopted = decision => decision === 'edit' || decision === 'accept';
const taxonomy = {};
for (const name of ['equipment','muscles','movement','laterality','measurement']) {
  const file = new URL(`../../data/taxonomy/${name}.json`,import.meta.url);
  taxonomy[name] = JSON.parse(readFileSync(file)).items;
}
const allowed = Object.fromEntries(Object.entries(taxonomy).map(([field,items]) => [field,new Set(items.map(i => i.id))]));
allowed.apparatus = new Set(taxonomy.equipment.flatMap(i => (i.children || []).map(c => c.id)));
allowed.primary_muscles = allowed.secondary_muscles = allowed.muscles;
const lists = new Set(['equipment','apparatus','primary_muscles','secondary_muscles']);
const columns = {movement:'movement',equipment:'equipment_norm',apparatus:'apparatus',laterality:'load_type',measurement:'set_type'};

function proposal(row,field) {
  if (Object.hasOwn(allowed,field) && row.fields?.[field]) return row.fields[field];
  const match = /^names\.(en|it|fr|es|de)(_aliases)?$/.exec(field);
  if (!match) throw new Error('Unknown pack field '+field);
  const candidates = (row.names?.[match[1]] || []).filter(n => n.source.startsWith('llm'));
  const names = candidates.filter(n => match[2] ? n.kind !== 'name' : n.kind === 'name');
  if (!names.length) throw new Error('Missing name proposal '+field);
  return {value:match[2] ? names.map(({text,kind}) => ({text,kind})) : names[0].text, names};
}

function validate(field,value) {
  const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 200;
  if (field.startsWith('names.')) {
    if (field.endsWith('_aliases') ? Array.isArray(value) && value.every(n => text(n?.text) && ['alias','abbr','slang'].includes(n.kind)) : text(value)) return;
  } else if (lists.has(field) ? Array.isArray(value) && value.every(v => allowed[field].has(v)) : allowed[field]?.has(value)) return;
  throw new Error('Invalid reviewed value for '+field);
}

const sourceRow = r => db.prepare('SELECT * FROM exercises WHERE is_global=1 AND source=? AND external_id=?').get(r.source,r.external_id);
const linkOf = e => db.prepare('SELECT * FROM exercise_links WHERE source=? AND external_id=?').get(e.source,String(e.external_id));

// A UUID v5 of what the row stands for: a database rebuilt from the same
// sources and packs gets the same UUIDs, so phones do not keep dead copies.
const NAMESPACE = Buffer.from('6f1c2b1e8d4a4f0e9a3b7c5d2e1f0a9b','hex');
export function stableUuid(name) {
  const h = createHash('sha1').update(NAMESPACE).update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0,16).toString('hex');
  return `${x.slice(0,8)}-${x.slice(8,12)}-${x.slice(12,16)}-${x.slice(16,20)}-${x.slice(20)}`;
}
const rowUuid = e => stableUuid('row:'+e.source+':'+e.external_id);

function canonicalFor(e, revision, target, confidence = null) {
  const link = linkOf(e);
  const uuid = target || link?.canonical_uuid || rowUuid(e);
  const slug = foldText(e.name).replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'') || 'exercise';
  // A restore or an emptied group may have tombstoned it: a live link revives it.
  db.prepare(`INSERT INTO canonical_exercises(uuid,slug) VALUES(?,?) ON CONFLICT(uuid) DO UPDATE SET
    deleted_at=NULL,updated_at=datetime('now') WHERE deleted_at IS NOT NULL`).run(uuid,slug);
  db.prepare(`INSERT INTO exercise_links(canonical_uuid,source,external_id,exercise_id,revision,confidence,reviewed_by)
    VALUES(?,?,?,?,?,?,'owner') ON CONFLICT(source,external_id) DO UPDATE SET
    canonical_uuid=excluded.canonical_uuid,exercise_id=excluded.exercise_id,revision=excluded.revision,
    confidence=excluded.confidence,reviewed_by='owner',deleted_at=NULL,updated_at=datetime('now')
    WHERE canonical_uuid IS NOT excluded.canonical_uuid OR revision IS NOT excluded.revision OR
    confidence IS NOT excluded.confidence OR exercise_id IS NOT excluded.exercise_id OR deleted_at IS NOT NULL`)
    .run(uuid,e.source,String(e.external_id),e.id,revision,confidence ?? link?.confidence ?? null);
  return uuid;
}

function record(row,decision,entry,packId,value) {
  const field = decision.field;
  const id = JSON.stringify([row.source,String(row.external_id),field,row.input_hash]);
  const prior = db.prepare(`SELECT * FROM exercise_reviews WHERE source=? AND external_id=? AND field=? AND deleted_at IS NULL`)
    .get(row.source,String(row.external_id),field);
  if (prior?.decision === 'edit' && prior.input_hash !== row.input_hash && decision.decision !== 'edit') return false;
  const provenance = JSON.stringify({proposal:entry,review:decision,license:row.license,attribution:row.attribution});
  const args = [id,row.source,String(row.external_id),field,packId,row.input_hash,row.taxonomy_version,decision.decision,JSON.stringify(value),provenance];
  if (prior && prior.id !== id) db.prepare("UPDATE exercise_reviews SET deleted_at=datetime('now'),updated_at=datetime('now') WHERE id=?").run(prior.id);
  db.prepare(`INSERT INTO exercise_reviews(id,source,external_id,field,pack_id,input_hash,taxonomy_version,decision,value,provenance)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pack_id=excluded.pack_id,decision=excluded.decision,
    value=excluded.value,provenance=excluded.provenance,deleted_at=NULL,updated_at=datetime('now')
    WHERE pack_id!=excluded.pack_id OR decision!=excluded.decision OR value IS NOT excluded.value OR provenance!=excluded.provenance OR deleted_at IS NOT NULL`).run(...args);
  return true;
}

function applyNames(row,e,d,entry,value) {
  const locale = d.field.split('.')[1].split('_')[0];
  const items = !adopted(d.decision) ? [] : Array.isArray(value) ? value : [{kind:'name',text:value}];
  const ids = [];
  for (const [i,n] of items.entries()) {
    const id = JSON.stringify(['review',row.source,String(row.external_id),d.field,i]);
    ids.push(id);
    const src = d.decision === 'edit' ? 'owner' : entry.names.find(c => c.text === n.text)?.source;
    db.prepare(`INSERT INTO exercise_names(id,exercise_id,locale,text,fold,kind,scope,source,license,license_url,source_url,author)
      VALUES(?,?,?,?,?,?,'global',?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET exercise_id=excluded.exercise_id,text=excluded.text,
      fold=excluded.fold,kind=excluded.kind,source=excluded.source,license=excluded.license,license_url=excluded.license_url,
      source_url=excluded.source_url,author=excluded.author,deleted_at=NULL,updated_at=datetime('now')
      WHERE exercise_id!=excluded.exercise_id OR text!=excluded.text OR kind!=excluded.kind OR source!=excluded.source
      OR license IS NOT excluded.license OR license_url IS NOT excluded.license_url OR source_url IS NOT excluded.source_url
      OR author IS NOT excluded.author OR deleted_at IS NOT NULL`).run(id,e.id,locale,n.text,foldText(n.text),n.kind,src,
      row.license?.name ?? null,row.license?.url ?? null,row.attribution?.source_url ?? null,row.attribution?.author ?? null);
  }
  db.prepare(`UPDATE exercise_names SET deleted_at=datetime('now'),updated_at=datetime('now')
    WHERE exercise_id=? AND scope='global' AND (source='owner' OR source LIKE 'llm%') AND locale=?
    AND (kind='name')=? AND deleted_at IS NULL AND id NOT IN (SELECT value FROM json_each(?))`)
    .run(e.id,locale,Number(!d.field.endsWith('_aliases')),JSON.stringify(ids));
}

// Recompute from the active members so removing a link also removes that
// member's contribution. Explicit edits win ties, then stable source/id order.
function project(uuid) {
  const reviews = db.prepare(`SELECT r.field,r.value FROM exercise_reviews r JOIN active_exercise_links l
    ON l.source=r.source AND l.external_id=r.external_id WHERE l.canonical_uuid=? AND r.deleted_at IS NULL
    AND r.decision IN ('accept','edit') ORDER BY (r.decision='edit') DESC,r.source,r.external_id`).all(uuid);
  const values = {}, muscles = {};
  for (const {field,value} of reviews) {
    if (field.endsWith('_muscles')) muscles[field] ??= JSON.parse(value);
    else if (Object.hasOwn(columns,field)) values[columns[field]] ??= lists.has(field) ? value : JSON.parse(value);
  }
  if (Object.keys(muscles).length) values.muscles_norm = JSON.stringify(muscles);
  const keys = [...Object.values(columns),'muscles_norm'];
  const params = keys.map(k => values[k] ?? null);
  db.prepare(`UPDATE canonical_exercises SET ${keys.map(k => k+'=?')}, enriched_at=datetime('now'),updated_at=datetime('now')
    WHERE uuid=? AND (enriched_at IS NULL OR ${keys.map(k => k+' IS NOT ?').join(' OR ')})`).run(...params,uuid,...params);
}

function merge(group,d,packId,touched) {
  const excluded = new Set((d.exclude_members || []).map(key));
  const members = new Set(group.members.map(key));
  for (const k of excluded) if (!members.has(k)) throw new Error('Unknown excluded member');
  // The audited group retains its UUID across re-import and later exclusions.
  const revision = packId+':'+group.proposal_id;
  let uuid = db.prepare('SELECT canonical_uuid FROM exercise_links WHERE revision=? LIMIT 1').get(revision)?.canonical_uuid;
  const included = group.members.filter(m => !excluded.has(key(m)));
  for (const member of group.members) {
    const e = sourceRow(member);
    if (!e) continue; // a later source import replays the reviewed file
    const old = linkOf(e);
    if (old) touched.add(old.canonical_uuid);
    if (!adopted(d.decision) || excluded.has(key(member)) || included.length < 2) {
      if (old?.revision === revision) touched.add(canonicalFor(e,'owner:unlinked',rowUuid(e)));
      continue;
    }
    uuid ??= stableUuid('group:'+revision);
    touched.add(canonicalFor(e,revision,uuid,group.confidence));
    record({...member,input_hash:revision,taxonomy_version:group.taxonomy_version},
      {...d,field:'duplicate'}, {members:group.members,confidence:group.confidence},packId,uuid);
  }
}

export function applyEnrichmentPack(rows,{packId,decisions,proposals=[],ossLinks=[],decided=new Set()} = {}) {
  if (!decisions) return;
  if (!packId || decisions.schema !== schema || decisions.pack_id !== packId) throw new Error('Review schema or pack_id mismatch');
  const bySource = new Map(rows.filter(r => ['wger','free-db'].includes(r.source)).map(r => [key(r),r]));
  const groups = new Map(proposals.map(p => [p.proposal_id,p]));
  db.transaction(() => {
    const touched = new Set();
    for (const d of decisions.decisions || []) {
      if (d.internal_only || d.source === 'exercisedb-oss' || (!adopted(d.decision) && d.decision !== 'reject')) continue;
      const decidedKey = JSON.stringify([d.source,String(d.external_id),d.field]);
      if (decided.has(decidedKey)) throw new Error('Field decided by an earlier pack: '+decidedKey);
      decided.add(decidedKey);
      const row = bySource.get(key(d));
      if (!row?.input_hash || row.taxonomy_version !== 'v0' || row.taxonomy_version !== decisions.taxonomy_version) throw new Error('Missing or incompatible pack row');
      const entry = proposal(row,d.field);
      const proposed = lists.has(d.field) && Array.isArray(entry.value) ? [...entry.value].sort() : entry.value;
      if (!isDeepStrictEqual(proposed,d.proposed)) throw new Error('Reviewed proposal differs from pack');
      const value = d.decision === 'edit' ? d.value : entry.value;
      if (adopted(d.decision)) validate(d.field,value);
      const e = sourceRow(row);
      if (!e || !record(row,d,entry,packId,value)) continue;
      const link = linkOf(e);
      if (adopted(d.decision) || link) {
        touched.add(canonicalFor(e,link?.revision || row.input_hash,null,link?.confidence ?? entry.confidence));
        if (d.field.startsWith('names.')) applyNames(row,e,d,entry,value);
      }
    }
    for (const d of decisions.duplicates || []) {
      if (!adopted(d.decision) && d.decision !== 'reject') continue;
      const group = groups.get(d.proposal_id);
      if (!group || group.taxonomy_version !== decisions.taxonomy_version) throw new Error('Unknown duplicate proposal');
      if (adopted(d.decision)) {
        const excluded = new Set((d.exclude_members || []).map(key));
        for (const member of group.members) {
          if (member.source !== 'exercisedb-oss' || excluded.has(key(member))) continue;
          const link = ossLinks.find(l => l.canonical_proposal_id === group.proposal_id && key(l) === key(member));
          if (!link || link.taxonomy_version !== group.taxonomy_version) throw new Error('Missing reviewed OSS link');
        }
      }
      merge(group,d,packId,touched);
    }
    for (const uuid of touched) {
      if (db.prepare('SELECT 1 FROM active_exercise_links WHERE canonical_uuid=? LIMIT 1').get(uuid)) project(uuid);
      else db.prepare("UPDATE canonical_exercises SET deleted_at=datetime('now'),updated_at=datetime('now') WHERE uuid=? AND deleted_at IS NULL").run(uuid);
    }
  })();
}

// The generator stamps the review page, not the JSONL rows. Use its independent
// manifest and verify the actual member set before accepting a duplicate.
export function applyPackFiles(directory, decisionsFile, reviewPage, decided = new Set()) {
  const decisions = JSON.parse(readFileSync(decisionsFile,'utf8'));
  const read = name => readFileSync(join(directory,name),'utf8');
  const jsonl = name => existsSync(join(directory,name)) ? read(name).split(/\r?\n/).filter(Boolean).map(s => JSON.parse(s)) : [];
  const page = readFileSync(reviewPage,'utf8').match(/^const D = (\{.*\});$/m);
  if (!page) throw new Error('Missing owner review manifest');
  const manifest = JSON.parse(page[1]);
  if (manifest.meta.pack_id !== decisions.pack_id || manifest.meta.schema !== schema) throw new Error('Review pack_id mismatch');
  const proposals = jsonl('canonical-proposals.jsonl');
  const items = Object.values(manifest.items);
  const fields = new Map(items.map(i => [JSON.stringify([i.r,i.f]),i]));
  for (const d of decisions.decisions || []) {
    const item = fields.get(JSON.stringify([d.source+':'+d.external_id,d.field]));
    if (!item || !isDeepStrictEqual(item.p,d.proposed)) throw new Error('Field proposal differs from review');
  }
  const members = new Map(items.filter(i => i.f === 'duplicate').map(i => [i.pid,i.mem]));
  for (const d of decisions.duplicates || []) {
    const group = proposals.find(p => p.proposal_id === d.proposal_id);
    const reviewed = members.get(d.proposal_id);
    if (!group || !reviewed || !isDeepStrictEqual(group.members.map(m => m.source+':'+m.external_id).sort(),[...reviewed].sort())) {
      throw new Error('Duplicate proposal differs from review');
    }
  }
  applyEnrichmentPack([...jsonl('wger.jsonl'),...jsonl('free-db.jsonl')],{
    packId:manifest.meta.pack_id,proposals,decisions,ossLinks:jsonl('exercisedb-oss-links.jsonl'),decided});
}

// Packs build on each other (a v2 delta pack holds only what v1 left
// undecided), so they apply in the order given, each against its own
// decisions and review page. One pair that does not match its pack applies
// nothing at all, and so does a pack deciding a field an earlier one decided.
export const applyPackSeries = db.transaction(pairs => {
  const decided = new Set();
  for (const {packs,decisions,reviewPage} of pairs) applyPackFiles(packs,decisions,reviewPage,decided);
});

// EXERCISE_ENRICHMENT_DIR: one directory per pack, in order, separated by
// the platform's path delimiter. Each holds its packs, owner-review.html and
// the exported owner-decisions.json.
export function applyConfiguredPack(setting = process.env.EXERCISE_ENRICHMENT_DIR) {
  // A pack the owner has not reviewed yet decides nothing: it is left out.
  const directories = String(setting || '').split(delimiter).filter(d => d && existsSync(join(d,'owner-decisions.json')));
  if (!directories.length) return;
  // Runs at boot, before a seed and after an import. A stale or broken pack
  // must not stop any of them: the series rolls back, and the library carries
  // on as it was until the packs are fixed (the dry run reports the error).
  try {
    applyPackSeries(directories.map(d => ({packs:d,decisions:join(d,'owner-decisions.json'),reviewPage:join(d,'owner-review.html')})));
  } catch (e) {
    logger.warn(`[enrichment] packs not applied: ${e?.message || e}`);
  }
}
