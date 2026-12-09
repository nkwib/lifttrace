import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('reopening a migrated database preserves the schema, source identity and workout history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-migration-'));
  process.env.DB_PATH = join(dir, 'lifttrace.db');
  let db;
  try {
    db = (await import('../server/db.js?first')).default;
    db.prepare("INSERT INTO canonical_exercises(uuid,slug) VALUES('u','lift')").run();
    db.prepare("INSERT INTO exercise_links(canonical_uuid,source,external_id,exercise_id) VALUES('u','free-db','001',8)").run();
    db.prepare("INSERT INTO workout_log(date,exercises) VALUES('2026-01-02',?)").run('[{"exercise_id":8}]');
    const snapshot = () => ['sqlite_schema','canonical_exercises','exercise_links','workout_log'].map(
      table => db.prepare(`SELECT * FROM ${table} ORDER BY 1,2`).all());
    const before = snapshot();
    db.close();
    db = (await import('../server/db.js?second')).default;
    assert.deepEqual(snapshot(), before);
    assert.equal(db.prepare('SELECT external_id FROM exercise_links').get().external_id,'001');
  } finally { if (db?.open) db.close(); rmSync(dir,{recursive:true,force:true}); }
});

// The schema before the catalog layer: what origin/main's server/db.js
// leaves, the branch's tables, views, indexes and columns taken away.
function asBeforeCatalog(db) {
  for (const { type, name } of db.prepare(`SELECT type,name FROM sqlite_schema WHERE type IN ('view','table')
    AND (name LIKE 'catalog_%' OR name LIKE 'active_%' OR name IN ('canonical_exercises','exercise_links','exercise_names','exercise_media','exercise_reviews'))`).all()) {
    db.exec(`DROP ${type.toUpperCase()} IF EXISTS ${name}`);
  }
  for (const c of ['license', 'license_url', 'license_author']) db.exec(`ALTER TABLE exercises DROP COLUMN ${c}`);
}

test('a database from before the catalog upgrades in place, twice, and keeps its pictures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-upgrade-'));
  process.env.DB_PATH = join(dir, 'lifttrace.db');
  let db;
  try {
    db = (await import('../server/db.js?pre')).default;
    asBeforeCatalog(db);
    db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,img_url) VALUES (5,'Row','wger',77,1,'https://wger.de/media/row.png');
      INSERT INTO workout_log(date,exercises) VALUES('2026-01-02','[{"exercise_id":5}]')`);
    const counts = () => ['exercises', 'workout_log', 'users', 'programs'].map(t => db.prepare(`SELECT count(*) n FROM ${t}`).get().n);
    const before = { counts: counts(), rows: db.prepare('SELECT id,name,img_url FROM exercises').all() };
    db.close();
    for (const tag of ['up1', 'up2']) {
      db = (await import('../server/db.js?' + tag)).default;
      assert.deepEqual(counts(), before.counts, tag);
      assert.deepEqual(db.prepare('SELECT id,name,img_url FROM exercises').all(), before.rows);
      assert.deepEqual(db.prepare("SELECT kind,url FROM catalog_media_assets WHERE exercise_id=5").all().map(Object.values),
        [['still', 'https://wger.de/media/row.png']]);
      if (tag === 'up1') db.close();
    }
  } finally { if (db?.open) db.close(); rmSync(dir, { recursive: true, force: true }); }
});
