import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextTarget } from '../src/lib/progression.js';

const src = readFileSync(new URL('../src/components/diary/SupersetCard.svelte', import.meta.url), 'utf8');
const sets = (n, reps, weight) => Array.from({ length: n }, () => ({ reps, weight }));

test('superset members use nextTarget and the shared caption', () => {
  assert.match(src, /nextTarget/);
  assert.doesNotMatch(src, /progressionFor/);
  assert.match(src, /diary\.progression\.chip/);
  assert.doesNotMatch(src, /Last session hit target reps/);
  assert.doesNotMatch(src, /'\+2\.5' : '\+5'/);
});
test('superset members read their library equipment', () => {
  assert.match(src, /getExercise/);
});
test('owner superset members: lat machine 50 and push down 45 then 50', () => {
  const t = (equipment, weight) => nextTarget({ targetReps: '12', lastSets: sets(3, 12, weight), unit: 'kg', equipment });
  assert.deepEqual([t('machine', 50).weight, t('machine', 50).step], [55, 5]);
  assert.equal(t('cable', 45).weight, 50);
  assert.equal(t('cable', 50).weight, 55);
});
