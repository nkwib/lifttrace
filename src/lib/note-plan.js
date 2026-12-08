/**
 * note-plan.js: from what the user typed in the Note tab to a reviewable plan
 * and then to workout entries.
 *
 *   text --parseNotation/parseLine--> Session --resolve names--> plan --> entries
 *
 * Pure and offline. The parser reads structure only (workout-notation.js);
 * this module maps the exercise words to the library, applies the user's
 * answers (name choices, readings of an ambiguity) and builds the entries.
 *
 * Name resolution: fold, user aliases, library names (and aliases when the
 * API sends them), then token candidates. Nothing is guessed silently: an
 * unclear name or reading stays "amber" until the user picks one, and one
 * that is added while still amber goes in as suggested (the first
 * candidate, the suggested reading) with a `review` on the entry, which the
 * diary shows as a "Check" chip that asks the same question again. Only an
 * unknown name ("red") holds its block back.
 *
 * Stored shape (docs/notation.md "Plan to entries"):
 *  - sets are `completed: false`; raw targets stay in `target_reps` ("~10",
 *    "8-10", "max"); unknown reps are 0 (blank in the editor);
 *  - a drop (same movement, same load type) is an extra set in the same round
 *    with `drop: true` and the parent's `number`;
 *  - an attached hold, a change of load type or of implement is its own entry
 *    with `linked_to` (the parent's uuid) and `link_kind`, in the same
 *    superset group as the parent, so it shows in every round under it.
 */
import { parseNotation, parseLine } from './workout-notation.js';
import { foldText } from './search-text.js';
import { newUuid } from './workout-uuid.js';

// ---- text helpers ------------------------------------------------------------------------------------

export const fold = (s) => foldText(String(s ?? '')).replace(/[^a-z0-9]+/g, ' ').trim();

const STOP = new Set(['al', 'alla', 'alle', 'allo', 'ai', 'agli', 'su', 'a', 'di', 'da', 'con', 'in', 'the', 'with', 'on',
  'of', 'x', 'e', 'per', 'del', 'della', 'dei', 'il', 'la', 'le', 'lo', 'i', 'gli', 'un', 'una']);
// Words people write for the same thing, folded. Kept small: the library's own aliases do the rest.
const SYN = { bicep: 'bicipiti', biceps: 'bicipiti', bicipite: 'bicipiti', tricep: 'tricipiti', triceps: 'tricipiti',
  tricipite: 'tricipiti', ab: 'addominali', abs: 'addominali', addominale: 'addominali', pushup: 'push up', pullup: 'pull up',
  pushups: 'push up', pullups: 'pull up', manubrio: 'manubri', trazione: 'trazioni', piegamento: 'piegamenti',
  alzata: 'alzate', affondo: 'affondi', stacco: 'stacchi', croce: 'croci' };
const MODIFIERS = new Set(['larghe', 'larghi', 'larga', 'largo', 'wide', 'strict', 'doppia', 'doppio', 'isom', 'isometria',
  'kettle', 'kg']);
const GENERIC = new Set(['esercizio', 'exercise', 'ex', 'machine', 'macchina', 'manubri', 'dumbbell', 'dumbbells', 'bilanciere',
  'barbell', 'cavo', 'cavi', 'cable', 'corpo', 'libero']);

export function tokens(text) {
  return fold(text).split(' ').filter(Boolean).flatMap(w => (SYN[w] || w).split(' ')).filter(w => !STOP.has(w));
}
const tokenKey = (toks) => [...toks].sort().join(' ');

/** Damerau-Levenshtein distance, capped: returns max + 1 above it. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

function tokMatch(q, a) {
  if (q === a) return 1;
  // An abbreviation ("ext" for "extension"): the typed word starts the library word.
  if (q.length >= 3 && a.length > q.length && a.startsWith(q)) return 0.7;
  if (q.length >= 3 && a.length >= 3) {
    const max = Math.min(q.length, a.length) >= 7 ? 2 : 1;
    if (editDistance(q, a, max) <= max) return 0.8;
  }
  return 0;
}

// ---- name resolution ---------------------------------------------------------------------------------

const _indexes = new WeakMap();
/** Exact and token indexes over a picker library (picker-library.js), built once per library. */
function indexOf(library) {
  let ix = _indexes.get(library);
  if (ix) return ix;
  ix = { exact: new Map(), byTokens: new Map(), aliasToks: [] };
  const push = (map, key, row) => { const l = map.get(key); if (!l) map.set(key, [row]); else if (!l.includes(row)) l.push(row); };
  for (const row of library.rows) {
    const names = new Set([row.name, ...(row.searchNames || []), ...(row.names || []).map(n => typeof n === 'string' ? n : n?.text),
      ...(row.aliases || []).map(n => typeof n === 'string' ? n : n?.text)].filter(Boolean));
    for (const name of names) {
      const f = fold(name);
      if (!f) continue;
      push(ix.exact, f, row);
      const toks = tokens(name);
      if (toks.length) { push(ix.byTokens, tokenKey(toks), row); ix.aliasToks.push({ row, toks }); }
    }
  }
  _indexes.set(library, ix);
  return ix;
}

/** Token overlap candidates (typo tolerant), best first, as library rows. */
export function candidates(library, qt, limit = 5) {
  const best = new Map();
  for (const { row, toks } of indexOf(library).aliasToks) {
    let m = 0, exactHits = 0, distinctive = false;
    for (const q of qt) {
      let s = 0;
      for (const a of toks) s = Math.max(s, tokMatch(q, a));
      if (s) { m += s; if (s === 1) exactHits++; if (!GENERIC.has(q) && q.length >= 3) distinctive = true; }
    }
    if (!m || !distinctive) continue;
    const covQ = m / qt.length, covA = m / toks.length;
    const contained = covA >= 0.99; // the whole alias is in the note ("plank" in "plank con tocco spalla")
    if (!((covQ >= 0.5 && covA >= 0.5) || contained)) continue;
    const score = covQ * 0.55 + covA * 0.45 + exactHits * 0.01;
    if (!best.has(row) || best.get(row) < score) best.set(row, score);
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([row]) => row);
}

/** The folded text -> library row a user alias points at. aliases: { [exerciseId]: [folded text] }. */
function learnedRow(library, aliases, folded) {
  for (const [id, list] of Object.entries(aliases || {})) {
    if (Array.isArray(list) && list.includes(folded)) {
      const row = library.byId.get(String(id));
      if (row) return row;
    }
  }
  return null;
}

/**
 * Resolve the exercise words of a note to a library row.
 * @returns {{ status: 'green'|'amber'|'red', row?: object, via?: string, candidates: object[], variant: string[] }}
 */
export function resolveName(text, library, aliases = {}) {
  const out = (status, extra = {}) => ({ status, candidates: [], variant: [], ...extra });
  const f = fold(text);
  if (!f) return out('red');
  const learned = learnedRow(library, aliases, f);
  if (learned) return out('green', { row: learned, via: 'learned' });
  const ix = indexOf(library);
  const hit = (rows, via, variant = []) => rows.length === 1 ? out('green', { row: rows[0], via, variant })
    : out('amber', { candidates: rows.slice(0, 5), via, variant });
  if (ix.exact.has(f)) return hit(ix.exact.get(f), 'name');
  const qt = tokens(text);
  if (!qt.length) return out('red');
  if (ix.byTokens.has(tokenKey(qt))) return hit(ix.byTokens.get(tokenKey(qt)), 'tokens');
  // Modifiers ("trazioni larghe") become the variant; the core is looked up.
  const core = qt.filter(w => !MODIFIERS.has(w));
  const variant = qt.filter(w => MODIFIERS.has(w));
  if (core.length && core.length < qt.length) {
    const fc = core.join(' ');
    const l = learnedRow(library, aliases, fc);
    if (l) return out('green', { row: l, via: 'learned', variant });
    if (ix.exact.has(fc)) return hit(ix.exact.get(fc), 'name', variant);
    if (ix.byTokens.has(tokenKey(core))) return hit(ix.byTokens.get(tokenKey(core)), 'tokens', variant);
  }
  if (core.length && core.every(w => GENERIC.has(w))) return out('red', { variant });
  const cands = candidates(library, core.length ? core : qt);
  return cands.length ? out('amber', { candidates: cands, via: 'overlap', variant }) : out('red', { variant });
}

/** The aliases map with `text` added for the exercise (what the user called it). */
export function withAlias(aliases, exerciseId, text) {
  const f = fold(text);
  if (!f || exerciseId == null) return aliases || {};
  const out = {};
  // One folded text belongs to one exercise: a new answer replaces the old.
  for (const [id, list] of Object.entries(aliases || {})) {
    const rest = (list || []).filter(a => a !== f);
    if (rest.length) out[id] = rest;
  }
  const key = String(exerciseId);
  out[key] = [...new Set([...(out[key] || []), f])];
  return out;
}

// ---- readings of an ambiguity -------------------------------------------------------------------------

// "15x8", "15x8x3" at the ambiguity's offset in the source (amb.text may be the first number only).
const CHAIN = /^(\d+(?:[.,]\d+)?)\s*[xX×*]\s*(\d+(?:[.,]\d+)?)(?:\s*[xX×*]\s*(\d+(?:[.,]\d+)?))?/;
const num = (s) => s == null ? null : parseFloat(String(s).replace(',', '.'));

/** A segment with a reading applied (on a copy). `src` is the parsed text. */
export function applyReading(seg, amb, readingId, src = '') {
  if (amb.kind === 'unit' || amb.kind === 'unknown_token') return applyQuantity(seg, amb, readingId);
  const at = amb.span ? src.slice(amb.span[0]) : '';
  const m = CHAIN.exec(at) || CHAIN.exec(amb.text || '');
  if (!m) return seg;
  const A = num(m[1]), B = num(m[2]), C = num(m[3]);
  const s = { ...seg, perSet: null };
  const id = String(readingId);
  if (id === 'weight_x_reps_x_sets') { s.load = A; s.reps = B; s.sets = C; }
  else if (id === 'sets_x_reps_x_weight') { s.sets = A; s.reps = B; s.load = C; }
  else if (/^weight/.test(id)) { s.load = A; s.reps = B; if (seg.sets === A) s.sets = null; }
  else if (/^sets/.test(id)) { s.sets = A; s.reps = B; if (seg.load === A || seg.load === B) s.load = null; }
  else if (/^reps/.test(id)) { s.reps = A; s.load = B; if (seg.sets === A) s.sets = null; }
  else return seg;
  return s;
}

// The number a unit or stray-number question is about: "60" of "60s", "24" of 24".
const LEAD = /\d+(?:[.,]\d+)?/;
const ambValue = (amb) => num(LEAD.exec(amb.text || '')?.[0]);

/**
 * A unit ("60s": a load or seconds) or a stray number (a load, reps, or
 * nothing) read one way. The parser has already applied its suggestion, so
 * that is undone first; every answer then gives its own segment. Seconds next
 * to reps, and inches, have no field on a reps set: they go in the notes.
 */
function applyQuantity(seg, amb, readingId) {
  const v = ambValue(amb);
  if (v == null) return seg;
  const s = { ...seg };
  if (amb.kind === 'unit' && amb.suggested === 'load' && s.load === v) s.load = null;
  if (amb.kind === 'unknown_token' && amb.suggested === 'reps' && s.reps === v) s.reps = null;
  switch (String(readingId)) {
    case 'load': s.load = v; break;
    case 'reps': s.reps = v; break;
    case 'rpe': s.rpe = v; break;
    case 'seconds': s.seconds = v; if (s.reps != null) s.note = `${v} s`; break;
    case 'inches': s.note = String(amb.text).trim(); break;
    default: break;   // 'ignore': the number is left out
  }
  return s;
}

/** The numbers of "15x8" / "15x8x3" at the ambiguity, for labels; the one number of "60s" or 24". */
export function ambNumbers(amb, src = '') {
  const m = (amb.span ? CHAIN.exec(src.slice(amb.span[0])) : null) || CHAIN.exec(amb.text || '');
  if (m) return [m[1], m[2], m[3]].filter(Boolean).map(x => x.replace(',', '.'));
  const n = LEAD.exec(amb.text || '');
  return [n ? n[0].replace(',', '.') : amb.text];
}

// The parser's flags carry no token, and one "asap" can raise two of them (what asap means, and whether it
// covers the last set or every set), so the key the parser's options.dialect is read with comes from the
// readings first.
const TOKEN_BY_READING = { last_set_failure: 'last set', all_sets: 'last set', short_bar: 'b.c', bilateral: 'doppia', amrap: 'asap', rpe: '@' };
export const dialectToken = (amb) => amb.token
  || (amb.readings?.some(r => r.id === 'per_side') && amb.readings.some(r => r.id === 'ez_bar') ? 'z lato' : null)
  || amb.readings?.map(r => TOKEN_BY_READING[r.id]).find(Boolean)
  || fold(amb.text).replace(/^\.+/, '');

export const ambKey = (amb, item) => `${amb.kind}:${fold(amb.text)}:${fold(item.raw)}`;
export const nameKey = (text) => `name:${fold(text)}`;

// ---- the plan ------------------------------------------------------------------------------------------

/**
 * @param text the Note field content
 * @param ctx {
 *   mode: 'line' | 'paste',
 *   library: picker library (pickerLibrary()),
 *   aliases: { [exerciseId]: [folded text] },
 *   dialect: { [token]: readingId },
 *   unit: 'kg' | 'lbs',
 *   choices: { [ambKey | nameKey | 'skip:' + memberKey]: readingId | exerciseId | true }  (this input only)
 * }
 */
export function buildPlan(text, ctx) {
  const { library, aliases = {}, dialect = {}, choices = {} } = ctx;
  const opts = { dialect, defaultUnit: ctx.unit === 'lbs' ? 'lb' : 'kg' };
  let title = null, unparsed = [];
  let rawBlocks;
  if (ctx.mode === 'line') {
    const items = parseLine(text, opts);
    const first = items.find(i => !i.continuation && i.segments?.[0]?.sets != null);
    const mains = items.filter(i => !i.continuation).length;
    rawBlocks = items.length ? [{ kind: mains > 1 ? 'superset' : 'single', rounds: mains > 1 && first ? first.segments[0].sets : null,
      items, raw: text, span: [0, text.length] }] : [];
  } else {
    const session = parseNotation(text, opts);
    title = session.title;
    rawBlocks = session.blocks;
    unparsed = session.unparsed || [];
  }
  const dialectAsks = new Map();
  const blocks = rawBlocks.map((b, bi) => {
    const members = [];
    let parent = null;
    let separate = false;
    for (const item of b.items || []) {
      const key = `${bi}:${item.span?.[0]}:${fold(item.raw)}`;
      let seg = { ...(item.segments?.[0] || {}) };
      const ambs = [];
      for (const amb of item.ambiguities || []) {
        if (amb.kind === 'dialect') {
          const token = dialectToken(amb);
          if (dialect[token] == null && !dialectAsks.has(token)) {
            dialectAsks.set(token, { token, text: amb.text, readings: amb.readings, suggested: amb.suggested, raw: item.raw });
          }
          continue;
        }
        const k = ambKey(amb, item);
        const chosen = choices[k];
        const reading = chosen || amb.suggested;
        if (amb.kind === 'sets_or_weight' || amb.kind === 'unit' || amb.kind === 'unknown_token') seg = applyReading(seg, amb, reading, text);
        if (amb.kind === 'grouping' && reading === 'separate') separate = true;
        ambs.push({ amb, key: k, state: chosen ? 'chosen' : 'pending', reading });
      }
      const m = {
        key, item, ambs, seg, segments: item.segments || [], perSide: !!item.perSide || item.laterality === 'unilateral',
        tails: item.tails || [], hints: item.hints || {}, role: 'main', parentKey: null, nameText: item.name?.text || null,
        res: null, pick: null, skip: !!choices['skip:' + key],
      };
      if (item.continuation && parent) {
        m.parentKey = parent.key;
        m.res = parent.res; m.pick = parent.pick; m.guess = parent.guess; m.nameText = parent.nameText;
        const isHold = seg.kind === 'hold' || (seg.seconds != null && seg.load == null && seg.reps == null);
        const parentEquip = parent.hints.equipment;
        const change = m.tails.includes('bilateral') || (m.hints.equipment && m.hints.equipment !== parentEquip);
        m.role = isHold ? 'hold' : change ? 'change' : 'drop';
      } else {
        const nk = nameKey(m.nameText || '');
        m.res = m.nameText ? resolveName(m.nameText, library, aliases) : { status: 'red', candidates: [], variant: [] };
        if (choices[nk]) m.pick = library.byId.get(String(choices[nk])) || null;
        else if (m.res.status === 'green') m.pick = m.res.row;
        // What an amber name is added as when nobody picks: the best candidate, checked later in the diary.
        m.guess = !m.pick && m.res.status === 'amber' ? m.res.candidates[0] || null : null;
        parent = m;
      }
      members.push(m);
    }
    return { index: bi, kind: b.kind, rounds: b.rounds ?? null, raw: b.raw, style: b.style ?? null, members, separate };
  });
  for (const b of blocks) for (const m of b.members) m.status = memberStatus(m);
  // A linked row follows its parent's name; it is resolved when the parent is.
  for (const b of blocks) for (const m of b.members) {
    if (m.parentKey) {
      const p = b.members.find(x => x.key === m.parentKey);
      m.pick = p?.pick || null; m.guess = p?.guess || null; m.status = p?.status === 'skip' ? 'skip' : memberStatus(m);
    }
  }
  const pending = blocks.flatMap(b => b.members).filter(m => m.status === 'amber' || m.status === 'red');
  // text and ctx let planToEntries read the other answers to an open question (the diary's Check chip).
  return { title, blocks, dialectAsks: [...dialectAsks.values()], pending, unparsed, text, ctx };
}

export function memberStatus(m) {
  if (m.skip) return 'skip';
  if (!m.pick) return m.res?.status === 'amber' ? 'amber' : 'red';
  if (m.ambs.some(a => a.state === 'pending')) return 'amber';
  return 'green';
}

/** True when a block is fully read: no member is amber or red (skipped ones are left out). */
export function blockReady(block) {
  const live = block.members.filter(m => m.status !== 'skip');
  return live.length > 0 && live.every(m => m.status === 'green');
}

/**
 * True when a block can be added. Ambers do not hold it back (they go in as
 * suggested and are checked in the diary); an unknown name does, until it is
 * picked, created or left out.
 */
export function blockAddable(block) {
  const live = block.members.filter(m => m.status !== 'skip');
  return live.length > 0 && live.every(m => m.pick || m.guess);
}

/** The members of a block whose name is unknown (red): they must be resolved or left out before Add. */
export const blockUnknown = (block) => block.members.filter(m => m.role === 'main' && m.status === 'red');

/**
 * What still holds a pasted block (Q4 A, Q5 B): there a guess is not added on
 * trust, so every open item must be answered first. In the order they are
 * asked: unknown names, guessed names, then open readings.
 * @returns {{ key: string, m: object, a?: object }[]}
 */
export function blockOpen(block) {
  const live = block.members.filter(m => m.status !== 'skip');
  const names = (st) => live.filter(m => m.role === 'main' && !m.pick && m.status === st).map(m => ({ key: m.key, m }));
  const ambs = live.flatMap(m => m.ambs.filter(a => a.state === 'pending').map(a => ({ key: a.key, m, a })));
  return [...names('red'), ...names('amber'), ...ambs];
}

// ---- plan to entries -----------------------------------------------------------------------------------

/** Sets in a block: the block's rounds, else the item's own "3x8", else 1. */
export function blockSets(block) {
  if (block.kind === 'cardio') return 1;
  if (block.rounds) return block.rounds;
  const main = block.members.find(m => m.role === 'main');
  return main?.seg?.sets ?? 1;
}

/** "8-10", "~10", "10", "max" or ''. */
export function targetText(seg) {
  if (!seg) return '';
  if (seg.kind === 'amrap') return 'max';
  if (seg.repsRange) return `${seg.repsRange[0]}-${seg.repsRange[1]}`;
  if (seg.reps == null) return '';
  return (seg.approx ? '~' : '') + seg.reps;
}

const LB_PER_KG = 2.2046226218;
const round1 = (n) => Math.round(n * 10) / 10;
/** A written weight in the user's unit. A unit written in the note wins and is converted; one that was not is theirs. */
export function loadIn(seg, unit) {
  if (seg.load == null) return 0;
  const written = seg.unitWritten ? seg.unit : null;
  if (written === 'kg' && unit === 'lbs') return round1(seg.load * LB_PER_KG);
  if (written === 'lb' && unit === 'kg') return round1(seg.load / LB_PER_KG);
  return seg.load;
}

function setFrom(seg, unit, laterality) {
  const set = { reps: seg.reps != null && !seg.approx && seg.kind !== 'amrap' ? seg.reps : 0, weight: loadIn(seg, unit), completed: false, notes: '' };
  if (seg.kind === 'amrap') set.amrap = true;
  if (seg.rpe != null) set.rpe = seg.rpe;
  if (seg.kind === 'hold' || seg.kind === 'time' || (seg.seconds != null && seg.reps == null)) { set.duration_sec = seg.seconds ?? 0; set.reps = 0; }
  if (seg.meters != null) { set.distance_m = seg.meters; set.reps = 0; }
  if (laterality === 'unilateral' && set.reps) { set.reps_l = set.reps; set.reps_r = set.reps; }
  return set;
}

/** The sets of one member over `n` rounds: every segment, one set per count, or per listed set. */
function setsOf(m, n, unit, laterality) {
  const out = [];
  const segs = m.segments.length ? m.segments.map((s, i) => i === 0 ? m.seg : s) : [m.seg];
  for (const seg of segs) {
    if (seg.perSet?.length) {
      for (const p of seg.perSet) out.push(setFrom({ ...seg, reps: p.reps ?? null, load: p.load ?? seg.load, perSet: null }, unit, laterality));
      continue;
    }
    const count = seg.sets ?? (segs.length === 1 || seg === segs[0] ? n : 1);
    for (let i = 0; i < count; i++) out.push(setFrom(seg, unit, laterality));
  }
  return out.length ? out : [setFrom(m.seg, unit, laterality)];
}

function entryOf(row, name, sets, extra = {}) {
  const working = sets.filter(s => !s.warmup && !s.drop);
  const first = extra.seg;
  const e = {
    uuid: newUuid(),
    exercise_id: row?.id ?? null,
    exercise_name: row?.name || name,
    target_sets: working.length || sets.length,
    target_reps: first ? targetText(first) : '',
    target_weight: first && first.load != null && first.kind !== 'hold' ? String(sets[0]?.weight || '') : '',
    notes: extra.notes || '',
    sets,
  };
  if (extra.loadType && extra.loadType !== 'bilateral') e.load_type = extra.loadType;
  if (extra.setType && extra.setType !== 'reps') e.set_type = extra.setType;
  if (e.set_type === 'time') { e.target_reps = ''; e.target_duration = String(sets[0]?.duration_sec || ''); }
  if (extra.linked) Object.assign(e, extra.linked);
  return e;
}

function setTypeOf(m, row) {
  const seg = m.seg;
  if (seg.kind === 'hold' || seg.kind === 'time' || (seg.seconds != null && seg.reps == null && seg.load == null)) return 'time';
  if (seg.kind === 'distance' || seg.meters != null) return 'distance';
  return row?.set_type && row.set_type !== 'reps' && seg.reps == null ? row.set_type : 'reps';
}

/**
 * Plan -> workout entries, for the blocks given (all by default). An entry
 * added with an open question carries `review` (see reviewOf).
 * @param opts { unit: 'kg'|'lbs', blockIndexes?: number[], review?: false }
 */
export function planToEntries(plan, opts = {}) {
  return entriesOf(plan, opts).out;
}

function entriesOf(plan, opts) {
  const unit = opts.unit === 'lbs' ? 'lbs' : 'kg';
  const out = [];
  const keys = new Map();
  const blocks = opts.blockIndexes ? plan.blocks.filter(b => opts.blockIndexes.includes(b.index)) : plan.blocks;
  for (const block of blocks) {
    const n = blockSets(block);
    const entries = [];
    const byKey = new Map();
    for (const m of block.members) {
      const row = m.pick || m.guess;
      if (m.skip || !row) continue;
      const seg = m.seg;
      if (m.role === 'main') {
        const loadType = !m.tails.includes('bilateral')
          && (m.perSide || m.tails.includes('unilateral') || row.load_type === 'unilateral') ? 'unilateral' : 'bilateral';
        const setType = setTypeOf(m, row);
        const sets = setsOf(m, block.rounds || (block.kind === 'cardio' ? 1 : n), unit, loadType);
        const notes = [m.res?.variant?.length ? m.res.variant.join(' ') : '', m.hints.equipment === 'ez_bar' ? 'EZ' : m.hints.equipment === 'kettlebell' ? 'kettlebell' : '',
          seg.loadRaw && seg.load == null ? seg.loadRaw : (seg.loadRaw ? seg.loadRaw : ''), seg.note || ''].filter(Boolean).join(' · ');
        const e = entryOf(row, m.nameText, sets, { seg, notes, loadType, setType, });
        entries.push(e); byKey.set(m.key, e);
        continue;
      }
      const p = byKey.get(m.parentKey);
      if (!p) continue;
      if (m.role === 'drop') {
        // Same movement, same load type: a second set in the same round, indented.
        const sets = [];
        let round = 0;
        for (const s of p.sets) {
          sets.push(s);
          if (s.drop) continue;
          round += 1;
          sets.push({ ...setFrom(seg, unit, p.load_type), drop: true, number: s.number ?? round });
        }
        p.sets = sets.map((s, i, all) => (s.number == null ? { ...s, number: all.slice(0, i).filter(x => !x.drop).length + 1 } : s));
        continue;
      }
      const base = { linked_to: p.uuid };
      const rounds = p.sets.filter(s => !s.drop).length;
      if (m.role === 'hold') {
        const sets = Array.from({ length: rounds }, () => setFrom({ ...seg, kind: 'hold' }, unit, 'bilateral'));
        const e = entryOf(p, p.exercise_name, sets, { seg, setType: 'time', linked: { ...base, link_kind: 'hold' } });
        e.exercise_id = p.exercise_id; e.exercise_name = p.exercise_name;
        entries.splice(entries.indexOf(p) + 1 + entries.filter(x => x.linked_to === p.uuid).length, 0, e);
        continue;
      }
      // A change of load type or implement ("asap 70 kg doppia", "kettle 20kg"): a linked member row.
      const bilateral = m.tails.includes('bilateral');
      const sets = Array.from({ length: rounds }, () => setFrom(seg, unit, bilateral ? 'bilateral' : p.load_type));
      const e = entryOf(row, m.nameText, sets, { seg, loadType: bilateral ? 'bilateral' : p.load_type,
        linked: { ...base, link_kind: 'change', link_label: bilateral ? 'bilateral' : (m.hints.equipment || null) } });
      entries.splice(entries.indexOf(p) + 1 + entries.filter(x => x.linked_to === p.uuid).length, 0, e);
    }
    // "separate" (grouping answered): each exercise keeps only its own linked rows.
    const groups = block.separate
      ? entries.reduce((g, e) => { if (!e.linked_to || !g.length) g.push([e]); else g[g.length - 1].push(e); return g; }, [])
      : [entries];
    for (const g of groups) {
      if (g.length < 2) continue;
      const id = newGroupId();
      g.forEach((e, i) => { e.superset_id = id; e.superset_size = g.length; e.superset_position = i; });
    }
    if (opts.review !== false && plan.ctx) {
      for (const m of block.members) {
        const e = byKey.get(m.key);
        const review = e && reviewOf(plan, block, m, e, entries, unit);
        if (review) e.review = review;
      }
    }
    for (const [k, e] of byKey) keys.set(k, e);
    out.push(...entries);
  }
  return { out, byKey: keys };
}

const newGroupId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// What a reading turns an entry into: its sets and targets, and the sets of the rows linked to it.
function shapeOf(entry, all) {
  return {
    sets: entry.sets, target_sets: entry.target_sets, target_reps: entry.target_reps, target_weight: entry.target_weight,
    ...(entry.target_duration != null ? { target_duration: entry.target_duration } : {}),
    set_type: entry.set_type || 'reps', notes: entry.notes || '',
    linked: all.filter(x => x.linked_to === entry.uuid).map(x => x.sets),
  };
}

/**
 * The questions still open on a member that is being added anyway, with every
 * answer worked out, so the diary can ask again and apply the answer without
 * the parser: `{ text, asks: [ask] }`, or null when nothing is open.
 *   name      { kind, text, chosen: exerciseId, options: [{ id, name }] }
 *   grouping  { kind, text, chosen, options: [{ id, label }], block: [uuid] }
 *   other     { kind, text, numbers, chosen, options: [{ id, label, ...shapeOf }] }
 */
function reviewOf(plan, block, m, e, entries, unit) {
  if (m.role !== 'main') return null;
  const asks = [];
  if (!m.pick && m.guess) {
    asks.push({ kind: 'name', text: m.nameText, chosen: m.guess.id,
      options: m.res.candidates.slice(0, 5).map(r => ({ id: r.id, name: r.name })) });
  }
  for (const a of m.ambs) {
    if (a.state !== 'pending') continue;
    const ask = { kind: a.amb.kind, text: a.amb.text, numbers: ambNumbers(a.amb, plan.text), chosen: a.reading };
    if (a.amb.kind === 'grouping') {
      // Asked once per block, on its first exercise, and only where the answer can still regroup the block
      // (a pasted note the parser already split by the suggested reading has one exercise per block).
      const mains = block.members.filter(x => x.role === 'main' && !x.skip && (x.pick || x.guess));
      if (mains.length < 2 || mains[0] !== m) continue;
      ask.options = a.amb.readings.map(r => ({ id: r.id, label: r.label }));
      ask.block = entries.map(x => x.uuid);
    } else {
      ask.options = a.amb.readings.map(r => {
        if (r.id === a.reading) return { id: r.id, label: r.label, ...shapeOf(e, entries) };
        const alt = buildPlan(plan.text, { ...plan.ctx, choices: { ...plan.ctx.choices, [a.key]: r.id } });
        const { out, byKey } = entriesOf(alt, { unit, blockIndexes: [block.index], review: false });
        const ae = byKey.get(m.key);
        return ae ? { id: r.id, label: r.label, ...shapeOf(ae, out) } : { id: r.id, label: r.label };
      });
    }
    asks.push(ask);
  }
  return asks.length ? { text: m.item.raw, asks } : null;
}

/** A short plan summary for a member: "4 × 6 @ 50 kg", "4 × 0:10", "1 km". */
export function segSummary(seg, sets, unit = 'kg') {
  const fmt = (n) => String(Math.round(n * 100) / 100);
  if (seg.meters != null) return seg.meters >= 1000 ? fmt(seg.meters / 1000) + ' km' : seg.meters + ' m';
  if ((seg.kind === 'time') && seg.seconds != null) return `${Math.floor(seg.seconds / 60)}:${String(seg.seconds % 60).padStart(2, '0')}`;
  const reps = seg.kind === 'amrap' ? 'max' : (seg.repsRange ? `${seg.repsRange[0]}-${seg.repsRange[1]}` : seg.reps != null ? (seg.approx ? '~' : '') + seg.reps : seg.seconds != null ? `${seg.seconds}″` : '–');
  const parts = [sets && sets > 1 ? `${sets} × ${reps}` : reps];
  if (seg.load != null) parts.push(`@ ${fmt(seg.load)} ${seg.unitWritten ? (seg.unit === 'lb' ? 'lb' : 'kg') : unit === 'lbs' ? 'lb' : 'kg'}`);
  else if (seg.loadRaw) parts.push(`@ ${seg.loadRaw}`);
  if (seg.rpe != null) parts.push(`RPE ${fmt(seg.rpe)}`);
  if (seg.note) parts.push(`· ${seg.note}`);
  return parts.join(' ');
}
