import assert from 'node:assert/strict';
import test from 'node:test';

import { mergeExercises } from '../server/lib/workout-merge.js';
import { newRecord, accumulateRecord, exerciseVolume } from '../server/lib/volume.js';
import { newBests, prKinds } from '../src/lib/pr-sets.js';

const ex = { name: 'Bench', exercise_id: 1 };

test('drop sets never set a record', () => {
  const rec = newRecord('Bench');
  accumulateRecord(rec, ex, { reps: 5, weight: 100, completed: 1 }, '2026-01-01');
  accumulateRecord(rec, ex, { reps: 8, weight: 200, completed: 1, drop: true }, '2026-01-01');
  assert.ok(!JSON.stringify(rec).includes('200'));
});

test('drop sets are not a PR on the client', () => {
  const kinds = prKinds(newBests(), ex, { reps: 8, weight: 200, completed: 1, drop: true });
  assert.ok(!kinds || kinds.length === 0);
});

test('volume still counts drop sets', () => {
  const v = exerciseVolume({ ...ex, sets: [
    { reps: 5, weight: 100, completed: 1 },
    { reps: 5, weight: 50, completed: 1, drop: true },
  ] });
  assert.equal(v, 750);
});

test('drop and link fields survive merge', () => {
  const server = [];
  const client = [{ uuid: 'a', name: 'x', linked_to: 'b', link_kind: 'hold', link_label: 'L',
    sets: [{ uuid: 's', reps: 5, weight: 50, drop: true, number: 2 }] }];
  const { merged } = mergeExercises(server, client, [], [], {}, {});
  assert.equal(merged[0].link_kind, 'hold');
  assert.equal(merged[0].linked_to, 'b');
  assert.equal(merged[0].link_label, 'L');
  assert.equal(merged[0].sets[0].drop, true);
});
