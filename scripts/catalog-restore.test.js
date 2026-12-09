// A restore of an archive from before the catalog tables keeps the catalog of
// the global exercises it keeps. A canonical row tombstoned anyway (an older
// build did that) comes back when the packs are applied again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { applyEnrichmentPack } = await import('../server/lib/enrichment-pack.js');
const { restoreCatalog } = await import('../server/lib/catalog-restore.js');
const { catalogRows } = await import('../server/lib/exercise-names.js');
const { catalogTables } = await import('../src/lib/catalog/transfer.js');
const read = f => JSON.parse(readFileSync(new URL('./fixtures/canonical-pack/' + f, import.meta.url)));
const rows = [read('free-db.jsonl')];
const opts = { packId: 'c1b567203146668a', proposals: [read('canonical-proposals.jsonl')], ossLinks: [read('exercisedb-oss-links.jsonl')], decisions: read('owner-decisions.json') };
const live = t => db.prepare(`SELECT count(*) n FROM ${t} WHERE deleted_at IS NULL`).get().n;
const first = () => catalogRows(db.prepare('SELECT * FROM exercises ORDER BY id').all(), null, 'it')[0];

test.beforeEach(() => {
  for (const t of [...catalogTables, 'exercises', 'users']) db.exec(`DELETE FROM ${t}`);
  db.exec(`INSERT INTO users(id,username,password_hash) VALUES (7,'ann','x');
    INSERT INTO exercises(id,name,source,external_id,is_global,equipment) VALUES
    (1,'Original','free-db','Bench_A',1,'["Machine"]'),(2,'Second','exercisedb-oss','oss-a',1,'[]'),(3,'Third','wger',42,1,'[]');
    INSERT INTO exercise_names(id,exercise_id,text,fold,locale,kind,scope,user_id,source) VALUES ('u7.mine',1,'Mine','mine','it','alias','user',7,'user')`);
  applyEnrichmentPack(rows, opts);
});

test('an archive without catalog tables keeps the global catalog and drops private aliases', () => {
  const before = Object.fromEntries(['canonical_exercises', 'exercise_links', 'exercise_reviews'].map(t => [t, live(t)]));
  const globalNames = db.prepare("SELECT count(*) n FROM exercise_names WHERE scope='global' AND deleted_at IS NULL").get().n;
  assert.ok(before.canonical_exercises > 0 && globalNames > 0);
  db.transaction(() => restoreCatalog({ users: [], exercises: [] }))();
  for (const [t, n] of Object.entries(before)) assert.equal(live(t), n, t);
  assert.equal(db.prepare("SELECT count(*) n FROM exercise_names WHERE scope='global' AND deleted_at IS NULL").get().n, globalNames);
  const alias = db.prepare("SELECT * FROM exercise_names WHERE id='u7.mine'").get();
  assert.ok(alias.deleted_at);
  assert.equal(alias.text, '');
  assert.deepEqual(first().equipment, ['bench']);
});

test('an archive with catalog tables replaces them', () => {
  const kept = db.prepare('SELECT * FROM canonical_exercises WHERE deleted_at IS NULL').all();
  db.transaction(() => restoreCatalog({ users: [], exercises: [], canonical_exercises: kept.slice(0, 1),
    exercise_links: [], exercise_names: [], exercise_media: [], exercise_reviews: [] }))();
  assert.equal(live('canonical_exercises'), 1);
  assert.equal(live('exercise_links'), 0);
  assert.equal(live('exercise_names'), 0);
});

test('re-applying the packs revives a tombstoned canonical row', () => {
  const uuid = first().canonical_uuid;
  assert.ok(uuid);
  for (const t of catalogTables) db.exec(`UPDATE ${t} SET deleted_at=datetime('now') WHERE deleted_at IS NULL`);
  applyEnrichmentPack(rows, opts);
  assert.equal(first().canonical_uuid, uuid);
  assert.deepEqual(first().equipment, ['bench']);
  const changes = db.prepare('SELECT total_changes() n').pluck();
  const before = changes.get();
  applyEnrichmentPack(rows, opts);
  assert.equal(changes.get(), before);
});
