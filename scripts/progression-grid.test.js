import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTarget, detectStall, stepFor } from '../src/lib/progression.js';

const sets = (n, reps, weight) => Array.from({ length: n }, () => ({ reps, weight }));
const next = (equipment, weight, unit = 'kg', targetReps = '10') =>
  nextTarget({ targetReps, lastSets: sets(3, 10, weight), unit, equipment })?.weight;

test('dumbbell stays on the grid the user is on (owner: 27.5 kg single-arm row)', () => {
  assert.equal(next('dumbbell', 27.5), 30);
  assert.equal(next('dumbbell', 26), 28);
  assert.equal(next('dumbbell', 20), 22);
  assert.equal(next('dumbbell', 22.5), 25);
  assert.equal(nextTarget({ targetReps: '10', lastSets: sets(3, 10, 27.5), unit: 'kg', equipment: 'dumbbell' }).step, 2.5);
});
test('a weight on neither grid keeps the bucket step', () => {
  assert.equal(next('dumbbell', 29.5), 31.5);
  assert.equal(stepFor('kg', 'dumbbell', 29.5), 2);
});
test('lb dumbbells have no finer grid to leave', () => {
  assert.equal(next('dumbbell', 50, 'lbs'), 55);
  assert.equal(next('dumbbell', 52.5, 'lbs'), 57.5);
});
test('other buckets unchanged (lat machine 50, push down 45 then 50)', () => {
  assert.equal(next('machine', 50), 55);
  assert.equal(next('cable', 45), 50);
  assert.equal(next('cable', 50), 55);
  assert.equal(next('barbell', 100), 102.5);
  assert.equal(next('', 27.5), 30);
});
test('assisted still gets nothing', () => {
  assert.equal(next('assisted machine', 27.5), undefined);
});

const hist = (top) => [0, 1, 2, 3, 4].map(i => ({
  date: `2026-0${1 + i}-15`, set_type: 'reps',
  sets: [{ completed: true, weight: top, reps: 8 }],
}));
test('deload suggestion stays on the grid', () => {
  const d = detectStall(hist(27.5), { unit: 'kg', equipment: 'dumbbell', today: '2026-12-01' });
  assert.equal(d.suggestedWeight, 22.5);
  assert.equal(d.step, 2.5);
  assert.equal(detectStall(hist(26), { unit: 'kg', equipment: 'dumbbell', today: '2026-12-01' }).suggestedWeight % 2, 0);
  assert.equal(detectStall(hist(30), { unit: 'kg', equipment: 'machine', today: '2026-12-01' }).suggestedWeight, 25);
});
