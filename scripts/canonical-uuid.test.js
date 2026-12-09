import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
process.env.DB_PATH = ':memory:';
const {default:db} = await import('../server/db.js');
const read = file => JSON.parse(readFileSync(new URL('./fixtures/canonical-pack/'+file,import.meta.url)));

test('a database rebuilt from the same sources and packs gets the same canonical UUIDs',async () => {
  const {applyEnrichmentPack} = await import('../server/lib/enrichment-pack.js');
  db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,equipment) VALUES
    (1,'Original','free-db','Bench_A',1,'["Machine"]'),(2,'Second','exercisedb-oss','oss-a',1,'[]'),(3,'Third','wger',42,1,'[]')`);
  const decisions = read('owner-decisions.json');
  const opts = {packId:decisions.pack_id,decisions,proposals:[read('canonical-proposals.jsonl')],ossLinks:[read('exercisedb-oss-links.jsonl')]};
  const uuids = () => db.prepare('SELECT uuid FROM canonical_exercises ORDER BY uuid').all().map(r => r.uuid);
  applyEnrichmentPack([read('free-db.jsonl')],opts);
  const first = uuids();
  assert.ok(first.length > 0);
  for (const uuid of first) assert.match(uuid,/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  db.exec(`DELETE FROM exercise_names WHERE scope<>'user'; DELETE FROM exercise_reviews;
    DELETE FROM exercise_links; DELETE FROM canonical_exercises;`);
  applyEnrichmentPack([read('free-db.jsonl')],opts);
  assert.deepEqual(uuids(),first);
});
