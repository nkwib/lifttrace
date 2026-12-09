import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { warmupOptsFor, stepFor } from '../src/lib/progression.js';
import { generateWarmupSets } from '../src/lib/planned-workout.js';
import { generateWarmupSets as serverGen } from '../server/lib/planned-workout.js';

const ramp = (equipment, unit, w) => generateWarmupSets(w, unit, warmupOptsFor(equipment, unit, w)).map((s) => s.weight);
const onGrid = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-9;

test('barbell: bar first, 2.5 kg / 5 lb plates, as before', () => {
  assert.deepEqual(ramp(['barbell'], 'kg', 60), [20, 30, 42.5, 50]);
  assert.deepEqual(ramp(['barbell'], 'lbs', 135), [45, 70, 95, 115]);
  assert.deepEqual(ramp([], 'kg', 60), ramp(undefined, 'kg', 60), 'unknown equipment keeps the default');
});

test('dumbbell kg: 26 kg warms up on the 2 kg rack, 27.5 on the 2.5 grid', () => {
  assert.deepEqual(ramp(['dumbbell'], 'kg', 26), [10, 16, 20]);
  assert.deepEqual(ramp(['dumbbell'], 'kg', 27.5), [10, 17.5, 22.5]);
  assert.equal(stepFor('kg', 'dumbbell', 26), 2);
  for (const w of [26, 27.5]) assert.ok(!ramp(['dumbbell'], 'kg', w).includes(15), `no 15 kg at ${w}`);
});

test('dumbbell lb and cable: no bar, member grid', () => {
  assert.deepEqual(ramp(['dumbbell'], 'lbs', 50), [20, 30, 40]);
  assert.deepEqual(ramp(['cable'], 'kg', 45), [20, 25, 35]);
  assert.deepEqual(ramp(['cable'], 'lbs', 100), [40, 60, 80]);
  assert.ok(ramp(['cable'], 'lbs', 95).every((w) => onGrid(w, 10)));
});

test('every ramp climbs, stays under the working weight and on the grid', () => {
  for (const equipment of [['dumbbell'], ['cable'], ['machine'], ['barbell'], ['smith machine']]) {
    for (const unit of ['kg', 'lbs']) {
      for (let w = 1; w <= 200; w += 0.5) {
        const opts = warmupOptsFor(equipment, unit, w);
        const ws = generateWarmupSets(w, unit, opts).map((s) => s.weight);
        const step = opts.step;
        assert.ok(ws.every((x, i) => x > 0 && x < w && (i === 0 || x > ws[i - 1]) && onGrid(x, step) || (i === 0 && opts.bar !== null && x === (unit === 'kg' ? 20 : 45))), `${equipment} ${unit} ${w}: ${ws}`);
        assert.deepEqual(serverGen(w, unit, opts), generateWarmupSets(w, unit, opts));
      }
    }
  }
});

test('both cards use the shared rule and the shared sticky note', () => {
  const read = (f) => readFileSync(new URL(`../src/components/diary/${f}`, import.meta.url), 'utf8');
  const ss = read('SupersetCard.svelte'), ex = read('ExerciseCard.svelte');
  assert.match(ss, /warmupOptsFor/);
  assert.match(ex, /warmupOptsFor/);
  assert.match(ss, /<StickyNote/);
  assert.match(ex, /<StickyNote/);
  assert.doesNotMatch(ss, /generateWarmupSets\([^,)]*, unit\)/, 'no barbell-only call');
});
