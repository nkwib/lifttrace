import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
process.env.DB_PATH = ':memory:';
const {default:db} = await import('../server/db.js');
const read = file => JSON.parse(readFileSync(new URL('./fixtures/canonical-pack/'+file,import.meta.url)));
test('only reviewed values and members reach the canonical library, repeat apply is a no-op',async () => {
  const {applyEnrichmentPack} = await import('../server/lib/enrichment-pack.js');
  const {catalogRows} = await import('../server/lib/exercise-names.js');
  db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,equipment) VALUES
    (1,'Original','free-db','Bench_A',1,'["Machine"]'),(2,'Second','exercisedb-oss','oss-a',1,'[]'),(3,'Third','wger',42,1,'[]');
    INSERT INTO exercise_names(id,exercise_id,text,fold,locale,kind,scope,source) VALUES('private',1,'Mine','mine','it','alias','user','user')`);
  const rows = [read('free-db.jsonl')], decisions = read('owner-decisions.json');
  const opts = {packId:'c1b567203146668a', proposals:[read('canonical-proposals.jsonl')],ossLinks:[read('exercisedb-oss-links.jsonl')], decisions};
  assert.throws(()=>applyEnrichmentPack(rows,{...opts,packId:'wrong'}),/pack_id/);
  applyEnrichmentPack(rows,{...opts,decisions:null});
  assert.equal(db.prepare('SELECT count(*) n FROM exercise_links').get().n,0);
  applyEnrichmentPack(rows,opts);
  const changes = () => db.prepare('SELECT total_changes() n').get().n;
  const before = changes();
  applyEnrichmentPack(rows,opts);
  assert.equal(changes(),before);
  const source = db.prepare('SELECT * FROM exercises ORDER BY id').all();
  assert.equal(source[0].equipment,'["Machine"]');
  const [first,second,third] = catalogRows(source,null,'it');
  assert.deepEqual(first.equipment,['Bench']);
  assert.deepEqual(first.equipment_ids,['bench']);
  assert.equal(first.canonical_uuid,second.canonical_uuid);
  assert.equal(third.canonical_uuid,null);
  assert.equal(first.set_type,null);
  assert.equal(first.movement,null);
  assert.deepEqual(first.names.map(n=>n.text).sort(),['Mine','Spinta']);
  const reviews = db.prepare('SELECT * FROM exercise_reviews WHERE field=?').all('measurement');
  assert.equal(reviews[0].decision,'reject');
  assert.equal(reviews[0].input_hash,rows[0].input_hash);
  assert.equal(JSON.parse(reviews[0].provenance).proposal.provenance.method,'consensus');
  assert.throws(()=>applyEnrichmentPack(rows,{...opts,decisions:{...decisions,decisions:[
    {...decisions.decisions[0],proposed:['cable']}]}}),/proposal/);
  await checkExclusion();
});

async function checkExclusion() {
  const {applyEnrichmentPack} = await import('../server/lib/enrichment-pack.js');
  const decisions = read('owner-decisions.json');
  decisions.decisions = [];
  decisions.duplicates[0].exclude_members = [{source:'exercisedb-oss',external_id:'oss-a'}];
  const options = {packId:decisions.pack_id,decisions,proposals:[read('canonical-proposals.jsonl')],ossLinks:[read('exercisedb-oss-links.jsonl')]};
  applyEnrichmentPack([read('free-db.jsonl')],options);
  const links = db.prepare('SELECT canonical_uuid FROM active_exercise_links ORDER BY exercise_id').all();
  assert.equal(links[0].canonical_uuid,links[2].canonical_uuid);
  assert.notEqual(links[0].canonical_uuid,links[1].canonical_uuid);
  const before = db.prepare('SELECT total_changes() n').get();
  applyEnrichmentPack([read('free-db.jsonl')],options);
  assert.deepEqual(db.prepare('SELECT total_changes() n').get(),before);
}
