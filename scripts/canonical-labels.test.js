// Accepted enrichment is stored as taxonomy ids. What the app shows, and what
// the statistics count, is the app's own vocabulary: the same muscles and
// load type on the card, in Muscle Balance and in the volume.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { catalogRows } = await import('../server/lib/exercise-names.js');
const { MUSCLE_LABELS, EQUIPMENT_LABELS, normalizedRow } = await import('../src/lib/catalog/normalized.js');
const { default: stats } = await import('../server/routes/stats.js');
const express = createRequire(new URL('../server/package.json', import.meta.url))('express');
const taxonomy = name => JSON.parse(readFileSync(new URL(`../data/taxonomy/${name}.json`, import.meta.url))).items;

test('the label maps cover the taxonomy exactly', () => {
  assert.deepEqual(MUSCLE_LABELS, Object.fromEntries(taxonomy('muscles').map(i => [i.id, i.app_slug ?? i.id.replaceAll('_', ' ')])));
  assert.deepEqual(EQUIPMENT_LABELS, Object.fromEntries(taxonomy('equipment').map(i => [i.id, i.labels.en])));
});

test('a card with accepted muscles and equipment shows app strings, ids kept apart', () => {
  const row = normalizedRow({ id: 1, equipment: ['Machine'], primary_muscles: ['Deltoids'], secondary_muscles: ['Trapezius'] },
    { uuid: 'u', equipment_norm: '["ez_bar"]', muscles_norm: '{"primary_muscles":["side_delts","hip_flexors"]}' });
  assert.deepEqual(row.primary_muscles, ['side delts', 'hip flexors']);
  assert.deepEqual(row.primary_muscle_ids, ['side_delts', 'hip_flexors']);
  assert.deepEqual(row.secondary_muscles, ['Trapezius']);
  assert.equal(row.secondary_muscle_ids, null);
  assert.deepEqual(row.equipment, ['EZ bar']);
  assert.deepEqual(row.equipment_ids, ['ez_bar']);
  const plain = normalizedRow({ id: 2, equipment: ['Machine'], primary_muscles: ['chest'] }, null);
  assert.deepEqual([plain.equipment, plain.primary_muscles, plain.primary_muscle_ids, plain.equipment_ids], [['Machine'], ['chest'], null, null]);
});

test('server statistics count the muscles and load type the card shows', async () => {
  db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,category,primary_muscles) VALUES
      (1,'Lateral raise','free-db','Raise',1,'chest','["chest"]');
    INSERT INTO canonical_exercises(uuid,slug,muscles_norm,load_type) VALUES('u','raise','{"primary_muscles":["side_delts"]}','unilateral');
    INSERT INTO exercise_links(canonical_uuid,source,external_id,exercise_id) VALUES('u','free-db','Raise',1);
    INSERT INTO workout_log(date,exercises) VALUES('2026-01-05','[{"exercise_id":1,"sets":[{"reps":10,"weight":10,"completed":true}]}]');`);
  const [card] = catalogRows(db.prepare('SELECT * FROM exercises').all(), null, 'en');
  assert.deepEqual([card.primary_muscles, card.load_type], [['side delts'], 'unilateral']);
  const app = express();
  app.use(stats);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(resolve => srv.once('listening', resolve));
  const get = path => fetch('http://127.0.0.1:' + srv.address().port + path).then(r => r.json());
  try {
    const balance = await get('/muscle-group-volume?start=2026-01-01&end=2026-01-31');
    assert.deepEqual(balance.map(b => [b.muscle, b.sets, b.volume]), [['shoulders', 1, 200]]);
    const effective = await get('/muscle-effective-sets?start=2026-01-01&end=2026-01-31');
    assert.equal(effective.chest || 0, 0);
    const [progress] = await get('/progress/1?start=2026-01-01&end=2026-01-31');
    assert.equal(progress.totalVolume, 200);
  } finally {
    srv.close();
  }
});
