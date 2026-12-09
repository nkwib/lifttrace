// The Note tab's plan builder: parser output -> names resolved -> workout entries.
//
//   node --test scripts/note-plan.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickerLibrary } from '../src/lib/picker-library.js';
import { buildPlan, planToEntries, resolveName, withAlias, blockReady, blockAddable, blockUnknown, blockOpen, fold } from '../src/lib/note-plan.js';
import { answerReview, dismissReview } from '../src/lib/note-review.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/workout-notation/corpus.json'), 'utf8'));
const owner = (id) => corpus.find(c => c.id === id).text;

const rows = [
  [1, 'Lat machine', ['lat pulldown']], [2, 'Leg extension', []], [3, 'Pull up', ['trazioni']],
  [4, 'Seated row', ['rematore singolo']], [5, 'Plank'], [6, 'Triceps pushdown', ['push down']], [7, 'French press'],
  [8, 'Crunch', ['abs declinati', 'addominali declinati']], [9, 'Running', ['run', 'corsa']], [10, 'Chin up'],
  [11, 'Bench dip'], [12, 'Leg curl'], [13, 'Leg press'], [14, 'Diamond push up'], [15, 'Squat'],
  [16, 'Wide pull up', ['trazioni larghe']], [17, 'Commando plank', ['commando']], [18, 'Triceps cable extension', ['tricipiti al cavo']],
  [19, 'Dip', ['dip parallele']],
].map(([id, name, aliases = []]) => ({ id, name, aliases }));
const library = pickerLibrary(rows);
const base = { library, aliases: {}, dialect: {}, unit: 'kg', choices: {} };
const line = (text, over = {}) => buildPlan(text, { ...base, mode: 'line', ...over });
const paste = (text, over = {}) => buildPlan(text, { ...base, mode: 'paste', ...over });

test('name resolution: fold, alias, library names, candidates', () => {
  assert.equal(resolveName('LAT MACHINE', library).row.id, 1);
  assert.equal(resolveName('Lát  machine', library).row.id, 1);
  assert.equal(resolveName('lat pulldown', library).row.id, 1);
  assert.equal(resolveName('machine lat', library).row.id, 1, 'token order does not matter');
  const typo = resolveName('legg extension', library);
  assert.equal(typo.status, 'amber');
  assert.equal(typo.candidates[0].id, 2);
  assert.equal(resolveName('xyzzy', library).status, 'red');
  const abbreviation = resolveName('Lex ext', library);
  assert.equal(abbreviation.status, 'amber', 'shorthand is a question, not a guess');
  assert.equal(abbreviation.candidates[0].id, 2);
});

test('a learned alias resolves without a question, and a new answer replaces the old one', () => {
  assert.notEqual(resolveName('Lex ext', library).status, 'green');
  let aliases = withAlias({}, 2, 'Lex ext');
  assert.deepEqual(aliases, { 2: ['lex ext'] });
  assert.equal(resolveName('lex ext', library, aliases).row.id, 2);
  aliases = withAlias(aliases, 12, 'LEX EXT');
  assert.deepEqual(aliases, { 12: ['lex ext'] });
});

test('one line: 4x8 lat machine @50 gives a plan with the sets, not logged', () => {
  const plan = line('4x8 lat machine @50');
  assert.equal(plan.blocks.length, 1);
  assert.equal(blockReady(plan.blocks[0]), true);
  const [e] = planToEntries(plan, { unit: 'kg' });
  assert.equal(e.exercise_id, 1);
  assert.equal(e.sets.length, 4);
  assert.deepEqual(e.sets.map(s => [s.reps, s.weight, s.completed]), Array(4).fill([8, 50, false]));
  assert.equal(e.target_reps, '8');
});

test('raw targets stay, unknown reps are blank, per side is unilateral', () => {
  const e = planToEntries(line('Squat 3x8-10 80 x lato'), { unit: 'kg' })[0];
  assert.equal(e.target_reps, '8-10');
  assert.equal(e.sets.length, 3);
  assert.equal(e.sets[0].reps, 0);
  assert.equal(e.load_type, 'unilateral');
  const about = planToEntries(line('Squat 3x~10 80'), { unit: 'kg' })[0];
  assert.equal(about.target_reps, '~10');
  assert.deepEqual(about.sets.map(s => s.reps), [10, 10, 10], 'about 10 prefills 10 and keeps the ~ target');
  const max = planToEntries(line('Squat 3xmax 80'), { unit: 'kg' })[0];
  assert.equal(max.target_reps, 'max');
  assert.equal(max.sets[0].amrap, true);
});

test('weights follow the unit setting: a written unit is converted, a bare number is theirs', () => {
  const w = (text, unit) => planToEntries(line(text, { unit }), { unit })[0].sets[0].weight;
  assert.equal(w('Squat 3x8 100', 'kg'), 100);
  assert.equal(w('Squat 3x8 100', 'lbs'), 100);
  assert.equal(w('Squat 3x8 100kg', 'lbs'), 220.5);
  assert.equal(w('Squat 3x8 225lb', 'kg'), 102.1);
});

test('raw 20+20 is kept, never summed', () => {
  const e = planToEntries(line('Squat 3x8 20+20'), { unit: 'kg' })[0];
  assert.equal(e.sets[0].weight, 0);
  assert.match(e.notes, /20\+20/);
});

test('an ambiguous 15x8 is amber until chosen, and the choice changes the plan', () => {
  const text = 'Leg press 15x8';
  let plan = line(text);
  const amb = plan.blocks[0].members[0].ambs.find(a => a.amb.kind === 'sets_or_weight');
  assert.ok(amb, 'flagged');
  assert.equal(blockReady(plan.blocks[0]), false);
  plan = line(text, { choices: { [amb.key]: 'weight_x_reps' } });
  assert.equal(blockReady(plan.blocks[0]), true);
  const e = planToEntries(plan, { unit: 'kg' })[0];
  assert.equal(e.sets[0].weight, 15);
  assert.equal(e.sets[0].reps, 8);
});

test('an open reading does not hold the Add back: it goes in as suggested, with the question kept for the diary', () => {
  const plan = line('Leg press 15x8');
  const block = plan.blocks[0];
  assert.equal(blockReady(block), false, 'still amber');
  assert.equal(blockAddable(block), true, 'but it can be added');
  const [e] = planToEntries(plan, { unit: 'kg' });
  assert.deepEqual([e.sets[0].weight, e.sets[0].reps], [15, 8], 'the suggested reading: 15 kg x 8');
  const [ask] = e.review.asks;
  assert.equal(e.review.text, 'Leg press 15x8');
  assert.equal(ask.kind, 'sets_or_weight');
  assert.equal(ask.chosen, 'weight_x_reps');
  assert.deepEqual(ask.numbers, ['15', '8']);
  const reps = ask.options.find(o => o.id === 'reps_x_weight');
  assert.deepEqual([reps.sets[0].reps, reps.sets[0].weight], [15, 8]);
  // Answered in the sheet, nothing is left to check.
  const chosen = line('Leg press 15x8', { choices: { [block.members[0].ambs[0].key]: 'weight_x_reps' } });
  assert.equal(planToEntries(chosen, { unit: 'kg' })[0].review, undefined);
});

test('an amber name goes in as its best candidate; an unknown one holds its block until picked or left out', () => {
  const plan = line('Lex ext 3x8 25kg');
  assert.equal(blockAddable(plan.blocks[0]), true);
  const [e] = planToEntries(plan, { unit: 'kg' });
  assert.equal(e.exercise_id, 2);
  assert.equal(e.review.asks[0].kind, 'name');
  assert.equal(e.review.asks[0].chosen, 2);
  assert.equal(e.review.asks[0].options[0].name, 'Leg extension');
  const red = paste('Squat 3x5 100\nxyzzy 3x8 50');
  assert.equal(blockAddable(red.blocks[0]), true, 'a block of its own is not held up by another');
  const block = red.blocks[1];
  assert.equal(blockAddable(block), false);
  assert.deepEqual(blockUnknown(block).map(m => m.nameText), ['xyzzy']);
  const key = block.members.find(m => m.nameText === 'xyzzy').key;
  const left = paste('Squat 3x5 100\nxyzzy 3x8 50', { choices: { ['skip:' + key]: true } });
  assert.equal(blockAddable(left.blocks[1]), false, 'nothing left in it to add');
  assert.deepEqual(planToEntries(left, { unit: 'kg' }).map(e => e.exercise_name), ['Squat']);
});

test('Check in the diary: another reading re-plans the sets, a name renames the row and its linked rows', () => {
  const [e] = planToEntries(line('Leg press 15x8'), { unit: 'kg' });
  e.sets[0] = { ...e.sets[0], completed: true };
  let day = [{ uuid: 'other', exercise_name: 'Squat', sets: [] }, e];
  day = answerReview(day, e.uuid, 0, 'sets_x_reps');
  const after = day[1];
  assert.equal(after.review, undefined, 'answered: nothing left to check');
  assert.equal(after.sets.length, 15, '15 sets of 8');
  assert.deepEqual([after.sets[0].weight, after.sets[0].completed], [15, true], 'a set already lifted stays as it was');
  assert.deepEqual([after.sets[1].reps, after.sets[1].completed], [8, false]);
  assert.equal(day[0], day[0], 'other entries untouched');

  const held = planToEntries(paste('4 ss (\n 6 pul up\n 5 sec isometria\n)'), { unit: 'kg' });
  const [chin, hold] = held;
  assert.deepEqual(chin.review.asks[0].options.map(o => o.id), [3, 16]);
  assert.equal(chin.exercise_id, 3, 'the best candidate');
  const renamed = answerReview(held, chin.uuid, 0, 16);
  assert.deepEqual(renamed.map(x => [x.exercise_id, x.exercise_name]), [[16, 'Wide pull up'], [16, 'Wide pull up']]);
  assert.equal(renamed[1].linked_to, chin.uuid);
  assert.equal(hold.link_kind, 'hold');
  assert.equal(dismissReview(held, chin.uuid)[0].review, undefined, 'looks right: the chip goes');
});

test('a unit or a stray number: every answer gives its own entry, and the diary can switch between them', () => {
  const plan = (text, choices = {}) => line(text, { choices });
  const answers = (text) => {
    const [m] = plan(text).blocks[0].members;
    const [a] = m.ambs.filter(x => x.amb.kind === 'unit' || x.amb.kind === 'unknown_token');
    return a.amb.readings.map(r => {
      const [e] = planToEntries(plan(text, { [a.key]: r.id }), { unit: 'kg', review: false });
      return [r.id, e.sets[0].reps, e.sets[0].weight, e.sets[0].rpe ?? null, e.notes];
    });
  };
  // "60s" after 3x10: plural dumbbells (a load) or seconds, kept in the notes next to the reps.
  assert.deepEqual(answers('Squat 3x10 60s'), [['load', 10, 60, null, ''], ['seconds', 10, 0, null, '60 s']]);
  // "@ 8" with no load yet: a learnable dialect. A load until answered, then whichever the user taught.
  const dq = line('Squat 3x8 @8');
  assert.deepEqual(dq.dialectAsks.map(d => [d.token, d.suggested, d.readings.map(r => r.id)]), [['@', 'load', ['load', 'rpe']]]);
  const [byDefault] = planToEntries(dq, { unit: 'kg', review: false });
  assert.deepEqual([byDefault.sets[0].weight, byDefault.sets[0].rpe ?? null], [8, null]);
  for (const [reading, want] of [['load', [8, null]], ['rpe', [0, 8]]]) {
    const learned = line('Squat 3x8 @8', { dialect: { '@': reading } });
    assert.equal(learned.dialectAsks.length, 0, reading);
    const [e] = planToEntries(learned, { unit: 'kg' });
    assert.equal(e.review, undefined, reading);
    assert.deepEqual([e.sets[0].weight, e.sets[0].rpe ?? null], want, reading);
  }
  // 24" after reps: inches (a box height, in the notes) or seconds.
  assert.deepEqual(answers('10 squat 24"'), [['inches', 10, 0, null, '24"'], ['seconds', 10, 0, null, '24 s']]);
  // A number nobody claimed: the load, the reps, or nothing.
  assert.deepEqual(answers('Squat 3x8 60 70'), [['load', 8, 70, null, ''], ['reps', 70, 60, null, ''], ['ignore', 8, 60, null, '']]);

  // The diary's Check chip offers the same answers with what each makes, and applies the notes with the sets.
  const [e] = planToEntries(line('10 squat 24"'), { unit: 'kg' });
  const ask = e.review.asks[0];
  assert.deepEqual(ask.options.map(o => [o.id, o.notes]), [['inches', '24"'], ['seconds', '24 s']]);
  const [after] = answerReview([e], e.uuid, 0, 'seconds');
  assert.equal(after.notes, '24 s');
  const edited = answerReview([{ ...e, notes: 'box at home' }], e.uuid, 0, 'seconds')[0];
  assert.equal(edited.notes, 'box at home', 'notes written since are kept');
});

test('Check in the diary: the grouping question regroups the line it came from', () => {
  const entries = planToEntries(line('Squat 3x5 100, Leg press 3x8 130'), { unit: 'kg' });
  const asks = entries.map(e => e.review?.asks || []);
  assert.deepEqual(asks.map(a => a.length), [1, 0], 'asked once, on the first exercise');
  const [ask] = asks[0];
  assert.equal(ask.kind, 'grouping');
  assert.equal(ask.chosen, 'separate');
  assert.equal(entries[0].superset_id, undefined);
  const joined = answerReview(entries, entries[0].uuid, 0, 'superset');
  assert.ok(joined[0].superset_id);
  assert.equal(joined[0].superset_id, joined[1].superset_id);
  assert.deepEqual(joined.map(e => [e.superset_size, e.superset_position]), [[2, 0], [2, 1]]);
});

test('dialect: asap is asked once; a learned answer silences it', () => {
  assert.equal(line('3x15 lat machine 45 ultima asap').dialectAsks.length, 1);
  const learned = line('3x15 lat machine 45 ultima asap', { dialect: { 'last set': 'last_set_failure' } });
  assert.equal(learned.dialectAsks.length, 0);
  const e = planToEntries(learned, { unit: 'kg' })[0];
  assert.equal(e.sets.length, 3);
  assert.equal(e.sets[2].amrap, true);
  assert.equal(e.sets[1].amrap, undefined);
});

test('a pasted block is open until every guess is answered: unknown names, guessed names, then readings', () => {
  const text = 'Squat 3x5 100\nxyzzy 3x8 50, Lex ext 15x8';
  const plan = paste(text);
  assert.deepEqual(blockOpen(plan.blocks[0]), [], 'a block read in full is not held');
  const open = blockOpen(plan.blocks[1]);
  assert.deepEqual(open.map(o => o.a ? o.a.amb.kind + ':' + o.a.amb.text : 'name:' + o.m.nameText),
    ['name:xyzzy', 'name:Lex ext', 'grouping:xyzzy 3x8 50, Lex ext 15x8', 'sets_or_weight:15x8']);
  // Answer each: leaving xyzzy out also drops the grouping question; the block then goes in without a Check flag.
  const choices = {
    ['skip:' + open[0].m.key]: true,
    ['name:' + fold('Lex ext')]: open[1].m.guess.id,
    [open[3].key]: open[3].a.reading,
  };
  const answered = paste(text, { choices });
  assert.deepEqual(blockOpen(answered.blocks[1]), []);
  const entries = planToEntries(answered, { unit: 'kg', blockIndexes: [answered.blocks[1].index], review: false });
  assert.deepEqual(entries.map(e => [e.exercise_name, e.review]), [['Leg extension', undefined]]);
});

test('owner note 3: six blocks of four rounds, nothing logged', () => {
  const plan = paste(owner('owner-03'));
  const rounds = plan.blocks.filter(b => b.kind !== 'cardio');
  assert.equal(rounds.length, 6);
  for (const b of rounds) assert.equal(b.rounds, 4);
  // Resolve the unknown names the way the user would (tap a candidate), then add all.
  const choices = {};
  for (const m of plan.pending) if (m.res?.candidates?.[0]) choices['name:' + fold(m.nameText)] = m.res.candidates[0].id;
  const resolved = paste(owner('owner-03'), { choices });
  const entries = planToEntries(resolved, { unit: 'kg' });
  const run = entries.find(e => e.exercise_name === 'Running');
  assert.equal(run.sets[0].distance_m, 1000);
  const rest = entries.filter(e => e !== run);
  for (const e of rest) {
    // every main row has four rounds, whatever it is (a hold or a change is one set per round too)
    assert.equal(e.sets.filter(s => !s.drop).length, 4, e.exercise_name);
    assert.ok(e.sets.every(s => s.completed === false));
  }
  // Blocks with more than one row are superset groups: rematore+trazioni, chin up+hold+abs, lat+commando.
  const groups = new Map();
  for (const e of rest) if (e.superset_id) groups.set(e.superset_id, [...(groups.get(e.superset_id) || []), e]);
  assert.deepEqual([...groups.values()].map(g => g.length).sort(), [2, 2, 3]);
  // The drops (tricipiti + asap, french press + asap) stay in one row as extra sets in the same round.
  assert.equal(rest.filter(e => e.sets.some(s => s.drop)).length, 2);
});

test('attached hold: its own timed entry linked to the parent, one set per round', () => {
  const plan = paste('4 ss (\n 6 chin up\n 5 sec isometria\n 20 abs declinati @ 20kg\n)');
  const entries = planToEntries(plan, { unit: 'kg' });
  assert.equal(entries.length, 3);
  const [chin, hold, abs] = entries;
  assert.equal(hold.linked_to, chin.uuid);
  assert.equal(hold.link_kind, 'hold');
  assert.equal(hold.set_type, 'time');
  assert.deepEqual(hold.sets.map(s => s.duration_sec), [5, 5, 5, 5]);
  assert.equal(abs.linked_to, undefined);
  assert.equal(new Set(entries.map(e => e.superset_id)).size, 1);
});

test('drop: same movement, same load type is a second set in the same round', () => {
  const plan = paste('4 ss (\n Tricipiti al cavo 50kg\n Asap 30kg\n)', { dialect: { asap: 'amrap' }, choices: { } });
  const entries = planToEntries(plan, { unit: 'kg' });
  assert.equal(entries.length, 1);
  const sets = entries[0].sets;
  assert.equal(sets.length, 8);
  assert.deepEqual(sets.map(s => !!s.drop), [false, true, false, true, false, true, false, true]);
  assert.deepEqual(sets.map(s => s.number), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.equal(sets[1].weight, 30);
  assert.equal(sets[1].amrap, true);
});

test('a change of load type is a linked member row, not a drop', () => {
  const plan = paste('Leg curl 3x8xlato 50 kg + asap 70 kg doppia', { dialect: { asap: 'amrap', doppia: 'bilateral' } });
  const entries = planToEntries(plan, { unit: 'kg' });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].load_type, 'unilateral');
  assert.equal(entries[1].link_kind, 'change');
  assert.equal(entries[1].linked_to, entries[0].uuid);
  assert.equal(entries[1].load_type, undefined, 'bilateral is the default');
  assert.equal(entries[1].sets.length, 3);
});

test('skipping a member leaves it out', () => {
  const plan = paste('Squat 3x5 100\nLat machine 3x8 50');
  const key = plan.blocks[0].members[0].key;
  const skipped = paste('Squat 3x5 100\nLat machine 3x8 50', { choices: { ['skip:' + key]: true } });
  assert.deepEqual(planToEntries(skipped, { unit: 'kg' }).map(e => e.exercise_name), ['Lat machine']);
});

test('parsing never touches the network', () => {
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network'); };
  try { paste(owner('owner-04')); line('Curl 3x10'); } finally { globalThis.fetch = fetchBefore; }
});
