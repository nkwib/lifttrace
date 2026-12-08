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
