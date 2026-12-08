// Tests for src/lib/workout-notation.js (the offline notation parser).
//
//   node --test scripts/workout-notation.test.js
//
// 1. the four owner notes, line by line
// 2. one test group per construct
// 3. fresh inputs that are not in the corpus (generalisation)
// 4. properties: determinism, junk input, spans, nothing dropped
// 5. corpus scoring (scripts/fixtures/workout-notation/corpus.json)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNotation, parseLine, NOTATION_VERSION } from '../src/lib/workout-notation.js';
import { toCorpusShape, scoreCase, summarize } from './fixtures/workout-notation/score.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/workout-notation/corpus.json'), 'utf8'));

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const items = (text, opts) => parseNotation(text, opts).blocks.flatMap(b => b.items);
const item = (text, opts) => items(text, opts)[0];
const seg = (text, opts) => item(text, opts).segments[0];
const kinds = (it) => it.ambiguities.map(a => a.kind);
const flagged = (it, kind) => it.ambiguities.find(a => a.kind === kind);

/** One compact line per item: `name: 4x 5r @45kg / 10s [side] [cont]`. */
function describeSegment(s) {
  const bits = [];
  if (s.perSet) {
    bits.push(`[${s.perSet.map(e => [e.reps != null && `${e.reps}r`, e.load != null && `${e.load}`, e.amrap && 'max'].filter(Boolean).join('@')).join(' ')}]`);
  } else {
    if (s.sets != null) bits.push(`${s.sets}x`);
    if (s.reps != null) bits.push(`${s.reps}r`);
    if (s.repsRange) bits.push(`${s.repsRange.join('-')}r`);
  }
  if (s.load != null) bits.push(`@${s.load}${s.unitWritten ? s.unit : ''}`);
  else if (s.loadRaw) bits.push(`@${s.loadRaw}`);
  if (s.seconds != null) bits.push(`${s.seconds}s`);
  if (s.meters != null) bits.push(`${s.meters}m`);
  if (s.kind === 'amrap') bits.push('max');
  return bits.join(' ');
}
const describe = (it) => `${it.name ? it.name.text : '~'}: ${it.segments.map(describeSegment).join(' / ')}`
  + `${it.perSide ? ' [side]' : ''}${it.continuation ? ' [cont]' : ''}`;

/** Items grouped by the source line they start on. */
function itemsByLine(text) {
  const starts = [];
  let o = 0;
  for (const l of text.split('\n')) { starts.push(o); o += l.length + 1; }
  const lineOf = (off) => starts.reduce((k, s, i) => (s <= off ? i : k), 0);
  const out = {};
  for (const b of parseNotation(text).blocks) {
    for (const it of b.items) (out[lineOf(it.span[0])] ??= []).push(describe(it));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Owner notes, line by line
// ---------------------------------------------------------------------------

const ownerText = (id) => corpus.find(c => c.id === id).text;

// Lines that carry no exercise: headers and the like. Every other line must yield items.
const OWNER = {
  'owner-01': {
    headers: [1],
    lines: {
      0: ['run: 1000m'],
      2: ['lat machine: 6r @50', 'trazioni: 6r', '~: 10s [cont]'],
      3: ['multi pulley larghi: 6r @100kg', 'plank con entro dentro braccio: 15r [side]'],
      4: ['Rematore singolo: 6r @27.5 [side]', 'addominali declinati: 20r @20kg'],
      5: ['French press: 8r @10kg', 'tricipiti su panca: 10r'],
      6: ['push down: 8r @45', '~: @35 max [cont]'],
      7: ['push back: 6r @10kg', 'diamond push up: 6r'],
    },
    blocks: [['cardio', null, null, 1], ...Array(6).fill(['superset', 4, 'session']).map((b, i) => [...b, [3, 2, 2, 2, 2, 2][i]])],
  },
  'owner-02': {
    headers: [1],
    lines: {
      0: ['run: 1000m'],
      2: ['Dumbbells: 8r @15', '~: @12.5 max [cont]'],
      3: ['Hammer curl: 6r @15 [side]', '~: @20kg [cont]'],
      4: ['bicep cavo: 8r @30kg [side]', 'Chin up: 5r'],
      5: ['Barra: 6r @20+20', 'spinte strette panca inclinata: 6r @17.5'],
      6: ['barra 45°: 10r @30kg', 'push up declinati: '],
    },
    blocks: [['cardio', null, null, 1], ...Array(5).fill(['superset', 4, 'session', 2])],
  },
  'owner-03': {
    headers: [1, 2, 5, 6, 7, 11, 12, 13, 16, 17, 20, 21, 23, 24, 25, 28],
    lines: {
      0: ['run: 1000m'],
      3: ['rematore singolo: 5r @27.5 [side]'],
      4: ['trazioni larghe: 5r'],
      8: ['chin up: 6r'],
      9: ['~: 5s [cont]'],
      10: ['abs declinati: 20r @20kg'],
      14: ['lat machine: 8r @50'],
      15: ['commando: 30s'],
      18: ['Tricipiti al cavo: @50kg'],
      19: ['~: @30kg max [cont]'],
      22: ['Dip Parallele: 6r'],
      26: ['french press: 6r @10kg'],
      27: ['~: @8kg max [cont]'],
    },
    blocks: [['cardio', null, null, 1], ['superset', 4, 'header', 2], ['superset', 4, 'header', 3], ['superset', 4, 'header', 2],
      ['superset', 4, 'header', 2], ['single', 4, 'header', 1], ['superset', 4, 'header', 2]],
  },
  'owner-04': {
    headers: [0],
    lines: {
      1: ['push down: 4x 5r @45kg', 'diamond push up: 10r'],
      2: ['French press: 3x 6r @30kg', 'strict chest press: @30kg max'],
      3: ['Dip parallale: 3x 5r', 'suspension: 10s'],
      4: ['Lex ext: 3x 8r @25kg [side]', 'squat isometrico a parete: 45s'],
      5: ['Leg curl: 3x 8r @50kg [side]', '~: @70kg max [cont]'],
      6: ['Leg press: 3x 8r @130kg', 'ab declinati: 20r'],
      7: ['Stacchi: 3x 8r @17.5kg', 'barchetta: 20s'],
      8: ['Addominali: 120r'],
      9: ['camminata: 300s'],
    },
    blocks: [['superset', 4, 'inline', 2], ...Array(6).fill(['superset', 3, 'inline', 2]), ['single', null, null, 1], ['cardio', null, null, 1]],
  },
};

for (const [id, exp] of Object.entries(OWNER)) {
  test(`owner note ${id}: every line is structure or a known header`, () => {
    const text = ownerText(id);
    const session = parseNotation(text);
    const byLine = itemsByLine(text);
    text.split('\n').forEach((line, k) => {
      if (!line.trim()) return;
      if (exp.headers.includes(k)) {
        assert.equal(byLine[k], undefined, `line ${k} is a header and must not become an exercise: ${line}`);
      } else {
        assert.ok(byLine[k], `line ${k} produced nothing: ${JSON.stringify(line)}`);
      }
    });
    assert.deepEqual(session.unparsed, [], 'nothing in an owner note may be left unparsed');
  });

  test(`owner note ${id}: items per line`, () => {
    const byLine = itemsByLine(ownerText(id));
    assert.deepEqual(byLine, exp.lines);
  });

  test(`owner note ${id}: block structure`, () => {
    const session = parseNotation(ownerText(id));
    const got = session.blocks.map(b => [b.kind, b.rounds, b.roundsSource, b.items.length]);
    const want = exp.blocks.map(b => (b.length === 4 ? b : [b[0], b[1], b[2], b[3]]));
    assert.deepEqual(got, want);
  });
}

test('owner notes: the dialect tokens are flagged, never silently resolved', () => {
  const all = Object.keys(OWNER).flatMap(id => items(ownerText(id)));
  const dialect = all.flatMap(it => it.ambiguities.filter(a => a.kind === 'dialect').map(a => a.text.toLowerCase()));
  for (const token of ['asap', 'z lato', 'b.c', 'doppia']) {
    assert.ok(dialect.some(t => t.includes(token)), `${token} should be flagged`);
  }
  const ax = all.flatMap(it => it.ambiguities.filter(a => a.kind === 'sets_or_weight').map(a => a.text));
  assert.deepEqual(ax.sort(), ['15x6', '15x8']);
});

test('owner notes: nothing is mis-structured when the owner dialect is learned', () => {
  const dialect = { asap: 'amrap', 'z lato': 'per_side', 'b.c': 'ez_bar', doppia: 'bilateral' };
  for (const id of Object.keys(OWNER)) {
    for (const it of items(ownerText(id), { dialect })) {
      assert.deepEqual(it.ambiguities.filter(a => a.kind === 'dialect'), [], `${id}: ${it.raw}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 2. Constructs
// ---------------------------------------------------------------------------

test('shape: session, block and item fields of the contract', () => {
  const s = parseNotation('Pull\nRow 3x10 60kg');
  assert.equal(s.version, NOTATION_VERSION);
  assert.equal(s.title, 'Pull');
  assert.deepEqual(Object.keys(s).sort(), ['blocks', 'title', 'unparsed', 'version']);
  const b = s.blocks[0];
  for (const k of ['kind', 'rounds', 'roundsSource', 'grouped', 'items', 'raw', 'span']) assert.ok(k in b, k);
  const it = b.items[0];
  for (const k of ['raw', 'span', 'name', 'continuation', 'perSide', 'segments', 'tails', 'hints', 'ambiguities']) assert.ok(k in it, k);
  for (const k of ['kind', 'sets', 'reps', 'repsRange', 'approx', 'load', 'unit', 'unitWritten', 'loadRaw', 'seconds', 'meters', 'perSet']) {
    assert.ok(k in it.segments[0], k);
  }
  assert.equal(it.name.text, 'Row');
  assert.equal('Pull\nRow 3x10 60kg'.slice(...it.name.span), 'Row');
});

test('empty and whitespace input give an empty session', () => {
  for (const t of ['', '   ', '\n\n', null, undefined]) {
    const s = parseNotation(t);
    assert.deepEqual([s.title, s.blocks, s.unparsed], [null, [], []]);
  }
});

test('AxB: sets x reps when the numbers are small and a load follows', () => {
  const s = seg('Squat 5x5 100kg');
  assert.deepEqual([s.sets, s.reps, s.load, s.unit, s.unitWritten], [5, 5, 100, 'kg', true]);
  assert.deepEqual(item('Squat 5x5 100kg').ambiguities, []);
  const t = seg('Squat 3x5 275');
  assert.deepEqual([t.sets, t.reps, t.load, t.unit, t.unitWritten], [3, 5, 275, null, false]);
});

test('AxB: weight x reps when A is a load by magnitude (flagged)', () => {
  const it = item('Squat 100x5');
  assert.deepEqual([it.segments[0].load, it.segments[0].reps, it.segments[0].sets], [100, 5, 1]);
  assert.equal(flagged(it, 'sets_or_weight') ?? null, null, '100x5 is clear: nothing to ask');
  const dec = item('Curl 12.5x10');
  assert.deepEqual([dec.segments[0].load, dec.segments[0].reps], [12.5, 10]);
  assert.ok(flagged(dec, 'sets_or_weight'));
});

test('AxB: an ambiguous pair applies the likely reading and flags it', () => {
  const it = item('Curl 15x8');
  const a = flagged(it, 'sets_or_weight');
  assert.ok(a, 'ambiguity expected');
  assert.equal(a.text, '15x8');
  assert.deepEqual(a.readings.map(r => r.id).sort(), ['reps_x_weight', 'sets_x_reps', 'weight_x_reps']);
  assert.equal(a.suggested, 'weight_x_reps');
  assert.deepEqual([it.segments[0].load, it.segments[0].reps], [15, 8]);
  // the span is the whole AxB, not only its first number
  const text = 'Curl 15x8';
  assert.equal(text.slice(...a.span), '15x8');
});

test('AxB: a magnitude that cannot be sets is flagged, never guessed silently', () => {
  const it = item('Squat 5x100');
  assert.ok(flagged(it, 'sets_or_weight'));
});

test('AxB: an explicit unit decides the reading', () => {
  const a = seg('Row 60kg x 10');
  assert.deepEqual([a.load, a.reps], [60, 10]);
  const b = seg('Row 10 x 60kg');
  assert.deepEqual([b.reps, b.load], [10, 60]);
  assert.deepEqual(item('Row 10 x 60kg').ambiguities, []);
});

test('AxB: rounds from a header mean the first number is not the set count', () => {
  const s = parseNotation('4 ss\n(\n Curl 15x8\n Row 40x10\n)');
  const [curl, row] = s.blocks[0].items;
  assert.equal(s.blocks[0].rounds, 4);
  assert.deepEqual([curl.segments[0].load, curl.segments[0].reps, curl.segments[0].sets], [15, 8, null]);
  assert.deepEqual([row.segments[0].load, row.segments[0].reps], [40, 10]);
  assert.ok(flagged(curl, 'sets_or_weight'));
});

test('weight x reps x sets', () => {
  const s = seg('Bench 140x3x3');
  assert.deepEqual([s.load, s.reps, s.sets], [140, 3, 3]);
});

test('decimal comma and decimal point', () => {
  assert.equal(seg('Curl 3x12 17,5').load, 17.5);
  assert.equal(seg('Curl 3x12 17.5kg').load, 17.5);
  const rows = items('Curl 3x12 17,5, Row 3x10 40');
  assert.equal(rows.length, 2, 'a comma between digits is a decimal, one with a space is a separator');
});

test('plates: 20+20 is a load note, never a summed or bar-adjusted load', () => {
  const s = seg('6 Barra 20+20');
  assert.equal(s.loadRaw, '20+20');
  assert.equal(s.load, null, 'no bar mass inferred, no sum');
  const t = seg('Bench 2 plates 5x5');
  assert.ok(t.loadRaw && /plate/.test(t.loadRaw));
  assert.equal(t.load, null);
});

test('dumbbell pair: 2xN keeps the pair as written', () => {
  const s = seg('Curl 3x12 2x30');
  assert.deepEqual([s.sets, s.reps, s.load, s.loadRaw], [3, 12, 30, '2x30']);
});

test('signed loads: +10kg weighted, -25 assisted', () => {
  const dip = item('Dip 3x8 +10kg');
  assert.deepEqual([dip.segments[0].load, dip.segments[0].unit], [10, 'kg']);
  assert.ok(dip.tails.includes('weighted'));
  const pull = item('Pull up 3x8 -25kg');
  assert.equal(pull.segments[0].load, -25);
  assert.ok(pull.tails.includes('assisted'));
});

test('units: kg, lb, # and the default unit', () => {
  assert.equal(seg('Row 3x10 60 lb').unit, 'lb');
  assert.equal(seg('Row 3x10 135#').unit, 'lb');
  const plain = seg('Squat 3x5 225');
  assert.deepEqual([plain.unit, plain.unitWritten], [null, false]);
  const lb = seg('Squat 3x5 225', { defaultUnit: 'lb' });
  assert.deepEqual([lb.unit, lb.unitWritten], ['lb', false], 'the default applies but is not "written"');
  const kg = seg('Squat 3x5 100kg', { defaultUnit: 'lb' });
  assert.deepEqual([kg.unit, kg.unitWritten], ['kg', true], 'a written unit always wins');
  const none = seg('Plank 3x45s', { defaultUnit: 'lb' });
  assert.equal(none.unit, null, 'no load, no unit');
});

test('per side: x lato, per leg, c/pierna, each hand', () => {
  for (const t of ['Lunge 3x10xlato 20kg', 'Lunge 3x10 per leg 20kg', 'Lunge 3x10 c/pierna 20kg', 'Press 3x10 per Seite 20kg']) {
    const it = item(t);
    assert.equal(it.perSide, true, t);
    assert.ok(it.tails.includes('per_side'), t);
  }
  assert.equal(item('Press 3x10 32kg each hand').perSide, false, 'each hand is the implement load, not per side reps');
});

test('per side: "Z lato" is flagged as a dialect token and applied as x lato', () => {
  const it = item('8 bicep cavo 30kg Z lato');
  const a = flagged(it, 'dialect');
  assert.equal(a.text, 'Z lato');
  assert.equal(a.suggested, 'per_side');
  assert.equal(it.perSide, true);
  const learned = item('8 bicep cavo 30kg Z lato', { dialect: { 'z lato': 'per_side' } });
  assert.equal(learned.perSide, true);
  assert.deepEqual(learned.ambiguities, []);
  const ez = item('8 bicep cavo 30kg Z lato', { dialect: { 'z lato': 'ez_bar' } });
  assert.equal(ez.perSide, false);
  assert.equal(ez.hints.equipment, 'ez_bar');
});

test('per side: "singolo" / "monopodalico" set perSide where the corpus annotates it', () => {
  const it = item('6 Rematore singolo 27.5');
  assert.equal(it.perSide, true);
  assert.ok(it.tails.includes('unilateral'));
  assert.equal(item('Glute bridge monopodalico 3x12xgamba').perSide, true);
});

test('holds and time: 10sec, 30", 45s, 1\'30, 5\' and clock time', () => {
  assert.deepEqual([seg('Plank 3x45s').kind, seg('Plank 3x45s').seconds, seg('Plank 3x45s').sets], ['hold', 45, 3]);
  assert.equal(seg('Plank 3x45"').seconds, 45);
  assert.equal(seg('Plank 1\'30').seconds, 90);
  assert.equal(seg('Plank 1:30').seconds, 90);
  assert.equal(seg('5\' camminata').seconds, 300);
  const iso = parseNotation('6 chin up\n 5 sec isometria').blocks.flatMap(b => b.items);
  assert.equal(iso[1].continuation, true);
  assert.equal(iso[1].segments[0].kind, 'hold');
  assert.ok(iso[1].tails.includes('isometric'));
});

test('a time after a rep count is seconds only when it is not a plural load', () => {
  const it = item('Squat 3x10 60s');
  assert.equal(it.segments[0].load, 60, '60s after reps is read as a load (flagged)');
  assert.ok(flagged(it, 'unit'));
});

test('inches vs seconds: 12" after a bare reps count is flagged', () => {
  const it = item('Box jump 5 reps 24"');
  assert.ok(flagged(it, 'unit') || it.segments[0].seconds === 24);
});

test('distance and cardio: 1km, 400m, 3 miles, interval work/rest', () => {
  assert.deepEqual([seg('1km run').kind, seg('1km run').meters], ['distance', 1000]);
  assert.equal(seg('Row 5x400m').meters, 400);
  assert.equal(seg('Row 5x400m').sets, 5);
  assert.equal(parseNotation('1km run').blocks[0].kind, 'cardio');
  assert.equal(parseNotation('20 min bike').blocks[0].kind, 'cardio');
  const iv = item('bike 10x(20s on/40s off)');
  assert.deepEqual([iv.segments[0].sets, iv.segments[0].seconds], [10, 20]);
  assert.ok(iv.notes.some(n => n.kind === 'rest' && n.seconds === 40));
  assert.equal(Math.round(seg('run 2 miles').meters), 3219);
});

test('AMRAP: max, to failure, a cedimento, 3xAMRAP', () => {
  for (const t of ['Pull up max', 'Pull up to failure', 'Pull up a cedimento', 'Pull up AMRAP']) {
    assert.equal(seg(t).kind, 'amrap', t);
  }
  const s = seg('Pullup 3xAMRAP');
  assert.deepEqual([s.kind, s.sets], ['amrap', 3]);
  assert.equal(seg('Pullup 3x max').sets, 3);
});

test('asap: a dialect token, applied as AMRAP and flagged until learned', () => {
  const it = items('8 push down 45, ASAP 35')[1];
  assert.equal(it.segments[0].kind, 'amrap');
  assert.equal(it.segments[0].load, 35);
  assert.equal(it.continuation, true);
  assert.equal(flagged(it, 'dialect').text, 'ASAP');
  const learned = items('8 push down 45, ASAP 35', { dialect: { asap: 'amrap' } })[1];
  assert.deepEqual(learned.ambiguities, []);
  const junk = items('8 push down 45, ASAP 35', { dialect: { asap: 'nonsense' } })[1];
  assert.ok(flagged(junk, 'dialect'), 'only a recognised value silences the question');
});

test('b.c and doppia are dialect tokens too', () => {
  const it = item('French press 3x6 30 kg b.c');
  assert.equal(flagged(it, 'dialect').suggested, 'ez_bar');
  assert.equal(it.hints.equipment, 'ez_bar');
  assert.deepEqual(item('French press 3x6 30 kg b.c', { dialect: { 'b.c': 'ez_bar' } }).ambiguities, []);
  const d = items('Leg curl 3x8 50 kg, asap 70 kg doppia')[1];
  assert.equal(flagged(d, 'dialect') != null, true);
  assert.ok(d.tails.includes('bilateral'));
});

test('last set to failure splits into two segments', () => {
  const it = item('Squat 3x15 45 ultima a cedimento');
  assert.deepEqual(it.segments.map(s => [s.kind, s.sets, s.reps, s.load]), [['work', 2, 15, 45], ['amrap', 1, 15, 45]]);
});

test('approximate and ranges: ~10, 12-ish, 8-10, 10?', () => {
  assert.equal(seg('Curl ~10 reps 20kg').approx, true);
  assert.equal(seg('Curl 12-ish 20kg').approx, true);
  assert.equal(seg('Curl 10? 20kg').approx, true);
  const r = seg('Squat 3x8-10 80');
  assert.deepEqual([r.sets, r.repsRange, r.reps, r.load], [3, [8, 10], null, 80]);
  assert.deepEqual(seg('Squat 8-10 reps 80').repsRange, [8, 10]);
});

test('RPE and RIR: @ after a load is RPE, @ alone is a load', () => {
  assert.equal(seg('Bench 150x3 @8').rpe, 8);
  assert.equal(seg('Bench 150x3 @8').load, 150);
  assert.equal(seg('Bench 3x5 100 RPE 8').rpe, 8);
  assert.equal(seg('Bench 3x5 100 RIR 2').rir, 2);
  assert.equal(seg('6 lat machine @50').load, 50);
});

test('bare @N with no load known: a load by default, a learnable dialect, RPE once learned', () => {
  for (const [text, v] of [['Bench 3x8 @8', 8], ['Alzate laterali 3x15 @8', 8], ['Curl 3x12 @10', 10], ['Squat 4x5 @7,5', 7.5]]) {
    const it = item(text);
    assert.equal(it.segments[0].load, v, text);
    assert.equal(it.segments[0].rpe, null, text);
    const a = flagged(it, 'dialect');
    assert.ok(a && a.text.startsWith('@'), text);
    assert.deepEqual(a.readings.map(r => r.id), ['load', 'rpe']);
    assert.equal(a.suggested, 'load');
    const asLoad = item(text, { dialect: { '@': 'load' } });
    assert.deepEqual([asLoad.segments[0].load, asLoad.segments[0].rpe, asLoad.ambiguities.length], [v, null, 0], text);
    const asRpe = item(text, { dialect: { '@': 'rpe' } });
    assert.deepEqual([asRpe.segments[0].load, asRpe.segments[0].rpe, asRpe.ambiguities.length], [null, v, 0], text);
  }
  // an unknown answer does not count as learned
  assert.ok(flagged(item('Bench 3x8 @8', { dialect: { '@': 'banana' } }), 'dialect'));
  // load known: RPE without a question. Above 10: a load without a question.
  assert.equal(item('Bench 3x8 100 @8').segments[0].rpe, 8);
  assert.equal(item('Bench 3x8 100 @8').ambiguities.length, 0);
  const big = item('Bench 3x12 @14');
  assert.deepEqual([big.segments[0].load, big.ambiguities.length], [14, 0]);
  assert.equal(item('6 lat machine @50', { dialect: { '@': 'rpe' } }).segments[0].load, 50);
});

test('BBB after a main lift is a continuation item tagged bbb, kept out of the lift above', () => {
  for (const line of ['BBB 5x10 135', 'Boring But Big 5x10 135', 'bbb 5x10 135']) {
    const s = parseNotation(`Squat 5x5 140\n${line}\nRow 3x10 60`);
    assert.equal(s.blocks.length, 3, line);
    const b = s.blocks[1].items[0];
    assert.equal(b.name, null);
    assert.equal(b.continuation, true);
    assert.deepEqual([b.segments[0].sets, b.segments[0].reps, b.segments[0].load], [5, 10, 135]);
    assert.ok(b.segments[0].tags.includes('bbb'));
    assert.equal(s.blocks[0].items[0].segments.length, 1);
    assert.equal(s.blocks[2].items[0].name.text, 'Row');
  }
  // after a header and its set lines, BBB still starts its own item
  const h = parseNotation('Squat\ntop set 150x3\nBBB 5x10 135');
  assert.equal(h.blocks.length, 2);
  assert.equal(h.blocks[1].items[0].continuation, true);
  assert.equal(parseNotation('Squat 5x5 140\nBBB 5x10 135').blocks.every(b => b.items.every(i => i.ambiguities.length === 0)), true);
});

test('per-set lists: 60x10 80x8 100x6 and 100x5 @7, 105x4 @8', () => {
  const s = seg('Bench 60x10 80x8 100x6');
  assert.deepEqual(s.perSet.map(e => [e.reps, e.load]), [[10, 60], [8, 80], [6, 100]]);
  assert.equal(s.sets, 3);
  const r = seg('Bench 100x5 @7, 105x4 @8');
  assert.deepEqual(r.perSet.map(e => [e.reps, e.load, e.rpe]), [[5, 100, 7], [4, 105, 8]]);
  assert.equal(r.load, null, 'the @ numbers are RPEs of the sets, not a load');
});

test('per-set units are written only when written', () => {
  const s = seg('Bench 60kgx10 80kgx8');
  assert.equal(s.unitWritten, true);
  const t = seg('Bench 60x10 80x8', { defaultUnit: 'lb' });
  assert.deepEqual([t.unit, t.unitWritten], ['lb', false]);
  assert.equal(t.perSet.every(e => !('unit' in e)), true);
});

test('slash lists: 8/7/6 reps, 50/40/30 drop set loads', () => {
  assert.deepEqual(seg('Curl 8/7/6 20kg').perSet.map(e => e.reps), [8, 7, 6]);
  const d = seg('Drop set 50/40/30 asap');
  assert.deepEqual(d.perSet.map(e => e.load), [50, 40, 30]);
  assert.ok(d.tags.includes('drop_set'));
});

test('rest-pause: a list of mini-sets, either order', () => {
  for (const t of ['Curl 10kg rest pause 12+5+3', 'Curl 12+5+3 rest pause 10kg']) {
    const s = seg(t);
    assert.deepEqual(s.perSet.map(e => e.reps), [12, 5, 3], t);
    assert.equal(s.load, 10, t);
    assert.ok(s.tags.includes('rest_pause'), t);
  }
  const mixed = item('Leg ext 1x15 + rest pause 5+4 40kg');
  assert.ok(mixed.segments.length >= 1);
});

test('AMRAP-plus and the result: 285x1+ (got 6)', () => {
  const s = seg('Bench 285x1+ (got 6)');
  assert.deepEqual(s.perSet.map(e => [e.reps, e.load, e.amrap]), [[6, 285, true]]);
});

test('program names are not rep lists', () => {
  const it = item('Press 5/3/1 week 3');
  assert.deepEqual(it.segments, []);
  assert.ok(it.notes.some(n => n.kind === 'program'));
});

test('tags: warm up, back off, top set', () => {
  assert.ok(seg('Warm up 2x10 20kg').tags.includes('warmup'));
  const s = parseNotation('Squat\ntop set 150x3 @8\nbackoff 3x5 130 @7');
  const it = s.blocks[0].items[0];
  assert.equal(it.name.text, 'Squat');
  assert.deepEqual(it.segments.map(g => g.tags), [['top_set'], ['backoff']]);
  assert.deepEqual(it.segments.map(g => [g.sets, g.reps, g.load, g.rpe]), [[1, 3, 150, 8], [3, 5, 130, 7]]);
});

test('hints: equipment and variants are reported, the name keeps the words', () => {
  const it = item('Hammer curl 3x10 al cavo 20kg');
  assert.equal(it.hints.equipment, 'cable');
  assert.ok(it.name.text.includes('cavo'));
  const wide = item('6 trazioni larghe');
  assert.equal(wide.hints.variant, 'wide');
  assert.equal(wide.name.text, 'trazioni larghe');
});

test('title, date and comments', () => {
  const s = parseNotation('Mon 12/3 - Pull\nRow 3x10 60kg\nrec 90s\nstretching');
  assert.equal(s.title, 'Pull');
  assert.deepEqual(s.unparsed.map(u => u.text), ['Mon 12/3', 'rec 90s', 'stretching']);
  assert.equal(s.blocks.length, 1);
  assert.equal(parseNotation('TRICIPITI GAMBE\nCurl 3x10').title, 'TRICIPITI GAMBE');
  assert.equal(parseNotation('Push day:\nBench 3x5 100').title, 'Push day');
});

test('unparsed keeps what it cannot place, with exact spans', () => {
  const text = 'Row 3x10 60kg\nfelt great today\n---\nCurl 3x10 15';
  const s = parseNotation(text);
  assert.equal(s.blocks.length, 2);
  for (const u of s.unparsed) assert.equal(text.slice(...u.span), u.text);
  assert.ok(s.unparsed.some(u => u.text === 'felt great today'));
});

test('rounds: "tutti superset da N" applies to every following block', () => {
  const s = parseNotation('tutti superset da 4\n- 6 lat machine @50, 6 trazioni\n- 8 push down 45, 6 dips');
  assert.deepEqual(s.blocks.map(b => [b.kind, b.rounds, b.roundsSource, b.grouped]), [['superset', 4, 'session', true], ['superset', 4, 'session', true]]);
});

test('rounds: "N ss (" blocks, also with "(" on its own line', () => {
  for (const t of ['4 ss (\n Curl 10 15kg\n Row 8 40kg\n)', '4 ss\n(\n Curl 10 15kg\n Row 8 40kg\n)']) {
    const b = parseNotation(t).blocks;
    assert.equal(b.length, 1, t);
    assert.deepEqual([b[0].kind, b[0].rounds, b[0].roundsSource, b[0].items.length], ['superset', 4, 'header', 2]);
  }
});

test('rounds: inline from the items own sets', () => {
  const b = parseNotation('Push down 4x5 45kg + 10 diamond push up').blocks[0];
  assert.deepEqual([b.kind, b.rounds, b.roundsSource, b.grouped], ['superset', 4, 'inline', true]);
  assert.equal(b.items[1].segments[0].reps, 10);
});

test('grouping: "+" and "più" group, "," without a header is flagged', () => {
  assert.equal(parseNotation('Curl 3x10 15 + Row 3x10 40').blocks[0].items.length, 2);
  assert.equal(parseNotation('6 Barra 20+20 più 6 spinte strette 17.5').blocks[0].items.length, 2);
  const sep = parseNotation('Biceps curl 3x10 20kg, Lat pulldown 3x10 50kg');
  assert.equal(sep.blocks.length, 2, 'each with its own sets: separate lifts');
  assert.ok(sep.blocks.every(b => b.items.every(i => kinds(i).includes('grouping'))));
  const ss = parseNotation('push down 8 45, 6 dips 10');
  assert.equal(ss.blocks.length, 1);
  assert.ok(kinds(ss.blocks[0].items[0]).includes('grouping'));
});

test('grouping: a nameless continuation is not a second exercise', () => {
  for (const line of ['8 push down 45, ASAP 35', '4x 8 push down 45, ASAP 35']) {
    const its = items(line);
    assert.equal(its.length, 2);
    assert.equal(its[1].continuation, true);
    assert.ok(its.every(i => !kinds(i).includes('grouping')), `${line}: no grouping question`);
  }
});

test('grouping: still asked for two named items, never under a rounds or superset header', () => {
  assert.ok(items('push down 8 45, 6 dips 10').some(i => kinds(i).includes('grouping')));
  for (const text of [
    'tutti superset da 4\nCurl 10 20, Row 10 40',
    'all supersets of 4\nCurl 10 20, Row 10 40',
    '4 ss\nCurl 10 20, Row 10 40',
    '4 ss (\nCurl 10 20, Row 10 40\n)',
    '4 ss (\nCurl 10 20\nRow 10 40\n)',
  ]) {
    assert.ok(items(text).length >= 2, text);
    assert.ok(items(text).every(i => !kinds(i).includes('grouping')), text);
  }
});

test('last set to failure: learnable through dialect "last set"', () => {
  const text = 'Squat 3x15 45 ultima a cedimento';
  const q = (it) => it.ambiguities.find(a => a.readings.some(r => r.id === 'all_sets'));
  assert.ok(q(item(text)), 'asked until learned');
  const last = item(text, { dialect: { 'last set': 'last_set_failure' } });
  assert.equal(q(last), undefined);
  assert.deepEqual(last.segments.map(s => [s.kind, s.sets]), [['work', 2], ['amrap', 1]]);
  const all = item(text, { dialect: { 'last set': 'all_sets' } });
  assert.deepEqual(all.ambiguities, []);
  assert.deepEqual(all.segments.map(s => [s.kind, s.sets]), [['amrap', 3]]);
  assert.ok(q(item(text, { dialect: { 'last set': 'nonsense' } })), 'only a recognised value silences it');
});

test('laterality: unilateral / bilateral from markers and tails', () => {
  const lat = (t) => item(t).laterality;
  for (const t of ['Curl 3x10 x lato 10', 'Lunge 3x10 per side', 'Row 3x12 each 20', 'Row singolo 3x10 20', 'Leg press monopodalica 3x10',
    'Press un braccio 3x8 20', 'Press single-arm 3x8 20', 'Press one-arm 3x8 20']) assert.equal(lat(t), 'unilateral', t);
  assert.equal(lat('Leg curl 3x8 50 doppia', { dialect: { doppia: 'bilateral' } }), 'bilateral');
  for (const t of ['Row both 3x10', 'Curl entrambe 3x10', 'Curl doppio 3x10']) assert.equal(lat(t), 'bilateral', t);
  assert.equal(lat('Squat 5x5 100kg'), undefined);
  assert.ok(!('laterality' in item('Squat 5x5 100kg')) || item('Squat 5x5 100kg').laterality === undefined);
});

test('cardio lexicon: clear multilingual cardio words make a cardio block', () => {
  for (const t of ['Comba 3x1min', 'Jump rope 5 min', 'Cuerda 3x2min', 'Cyclette 20 min', 'Bike 30 min', 'Vogatore 3x500m', 'Rower 2000m',
    'Remo 10 min', 'Ellittica 15 min', 'Treadmill 20 min', 'Tapis roulant 20 min', 'Camminata 30 min', 'Caminata 30 min', 'Corsa 5k',
    'Run 5k', 'Nuoto 20 min', 'Swim 400m', 'Assault bike 10 min', 'Ski erg 500m', 'Corda 3x2min', 'Salto della corda 3x1min']) {
    assert.equal(parseNotation(t).blocks[0].kind, 'cardio', t);
  }
  assert.equal(parseNotation('Rematore 3x10 40').blocks[0].kind, 'single');
  assert.equal(parseNotation('Comba 3x1min').blocks[0].items[0].segments[0].seconds, 60);
});

test('band colour goes to the item notes and the load note, not the name', () => {
  for (const [text, colour] of [['Trazioni elastico rosso 3x8', 'rosso'], ['Pull up red band 3x8', 'red']]) {
    const it = item(text);
    assert.ok(!/rosso|red/i.test(it.name.text), `${text}: name is ${it.name.text}`);
    assert.ok(it.notes.some(n => n.kind === 'band' && n.text === colour), text);
    assert.equal(it.segments[0].loadRaw, colour);
    assert.equal(it.hints.equipment, 'band');
  }
  assert.equal(item('Squat con elastico rosso 4x20').name.text, 'Squat con elastico');
});

test('exercises with no separator at all are split', () => {
  const b = parseNotation('squat 3x5 275 bench 3x5 195').blocks;
  assert.equal(b.length, 2);
  assert.deepEqual(b.map(x => x.items[0].name.text), ['squat', 'bench']);
  assert.deepEqual(b.map(x => x.items[0].segments[0].load), [275, 195]);
});

test('continuation: a nameless item continues the previous exercise', () => {
  const [a, b] = items('8 push down 45, ASAP 35');
  assert.equal(a.continuation, false);
  assert.equal(b.continuation, true);
  assert.equal(b.name, null);
  const kettle = items('Hammer curl 15x6xlato kettle 20kg')[1];
  assert.equal(kettle.continuation, true, 'an implement alone continues the previous exercise');
});

test('circuits: Circuito xN, EMOM, AMRAP, WOD with a rep scheme', () => {
  const c = parseNotation('Circuito x3\npush up 10\nsquat 15\nplank 30s').blocks[0];
  assert.deepEqual([c.kind, c.style, c.rounds, c.roundsSource, c.items.length], ['superset', 'circuit', 3, 'header', 3]);
  const e = parseNotation('EMOM 10\nmin 1: 10 burpee\nmin 2: 15 squat').blocks[0];
  assert.deepEqual([e.style, e.timeCapSeconds, e.rounds, e.items.map(i => i.label)], ['emom', 600, 5, ['min 1', 'min 2']]);
  const a = parseNotation('AMRAP 12\n5 pull up\n10 push up\nfatti 6 giri + 3 pull up').blocks[0];
  assert.deepEqual([a.style, a.timeCapSeconds, a.rounds], ['amrap', 720, 6]);
  assert.equal(a.partialRound.reps, 3);
  const w = parseNotation('WOD\n21-15-9\npull up\nthruster 40kg').blocks[0];
  assert.deepEqual([w.style, w.scheme, w.rounds], ['wod', [21, 15, 9], 3]);
  assert.deepEqual(w.items[0].segments[0].perSet.map(e => e.reps), [21, 15, 9]);
  assert.equal(w.items[1].segments[0].load, 40);
});

test('a rep scheme line with no WOD header still opens a scheme block', () => {
  const w = parseNotation('21-15-9\nthruster 40kg').blocks[0];
  assert.deepEqual([w.style, w.scheme], ['wod', [21, 15, 9]]);
});

test('slot labels: A1/A2 then B1/B2 become one superset each', () => {
  const b = parseNotation('A1. Squat 3x5 100\nA2. Pullup 3x5\nB1. Curl 3x10 15\nB2. Dips 3x10').blocks;
  assert.equal(b.length, 2);
  assert.deepEqual(b.map(x => x.items.map(i => i.label)), [['A1', 'A2'], ['B1', 'B2']]);
  assert.deepEqual(b.map(x => [x.kind, x.rounds]), [['superset', 3], ['superset', 3]]);
});

test('exercise header followed by set lines is one item', () => {
  const s = parseNotation('Squat\n5x5 100kg\n3x8 80kg');
  assert.equal(s.blocks.length, 1);
  assert.equal(s.blocks[0].items[0].name.text, 'Squat');
  assert.equal(s.blocks[0].items[0].segments.length, 2);
});

test('line mode: parseLine reads every line as exercises, no title or headers', () => {
  const list = parseLine('Row 3x10 60kg');
  assert.equal(list.length, 1);
  assert.equal(list[0].name.text, 'Row');
  assert.equal(parseLine('Pull').length, 1, 'a lone word is an exercise in line mode, not a title');
});

test('languages: German, Spanish, French, English', () => {
  assert.deepEqual([seg('Bankdrücken 5x5 80kg').sets, seg('Bankdrücken 5x5 80kg').load], [5, 80]);
  assert.equal(seg('Kniebeugen 5 Wdh mit 140 kg').load, 140);
  assert.equal(seg('Sentadilla 4x8 c/pierna 20kg').sets, 4);
  assert.equal(item('Sentadilla 4x8 c/pierna 20kg').perSide, true);
  assert.equal(seg('Squat 3 sets of 5 at 100kg').reps, 5);
  assert.equal(seg('Squat 3 sets of 5 at 100kg').sets, 3);
  assert.equal(seg('Squat 3 sets of 5 at 100kg').load, 100);
});

// ---------------------------------------------------------------------------
// 3. Fresh inputs, not from the corpus
// ---------------------------------------------------------------------------

const FRESH = [
  ['Deadlift 5x3 180kg', 'Deadlift: 5x 3r @180kg'],
  ['OHP 3x8 40', 'OHP: 3x 8r @40'],
  ['Goblet squat 3x12 24kg', 'Goblet squat: 3x 12r @24kg'],
  ['Face pull 3x15', 'Face pull: 3x 15r'],
  ['Walking lunge 3x20 steps', null],
  ['Farmer walk 3x40m 32kg', 'Farmer walk: 3x @32kg 40m'],
  ['Hip thrust 4x10 100kg', 'Hip thrust: 4x 10r @100kg'],
  ['Pull up 5x5', 'Pull up: 5x 5r'],
  ['Calf raise 4x15 60kg', 'Calf raise: 4x 15r @60kg'],
  ['Dead hang 3x30s', 'Dead hang: 3x 30s'],
  ['Ski erg 500m', 'Ski erg: 500m'],
  ['Incline press 3x10 22.5kg', 'Incline press: 3x 10r @22.5kg'],
];

for (const [text, want] of FRESH) {
  test(`fresh: ${JSON.stringify(text)}`, () => {
    const its = items(text);
    assert.ok(its.length >= 1, 'something must come out');
    if (want) assert.equal(describe(its[0]), want);
  });
}

test('fresh: a made-up note keeps its structure and loses no words', () => {
  const text = [
    'Leg day',
    'Back squat 4x6 120kg',
    'Romanian deadlift 3x8 90kg',
    '2 sets: Bulgarian split squat 8 per leg 20kg',
    'Calf raise 4x15 60kg',
  ].join('\n');
  const s = parseNotation(text);
  assert.equal(s.title, 'Leg day');
  assert.ok(s.blocks.length >= 3);
  assert.deepEqual(s.blocks[0].items[0].segments[0].load, 120);
  assert.equal(s.blocks.flatMap(b => b.items).find(i => /split/i.test(i.name?.text ?? ''))?.perSide, true);
});

// ---------------------------------------------------------------------------
// 4. Properties
// ---------------------------------------------------------------------------

test('deterministic: same input and options give identical output', () => {
  for (const c of corpus) {
    const a = JSON.stringify(parseNotation(c.text, { defaultUnit: c.default_unit }));
    const b = JSON.stringify(parseNotation(c.text, { defaultUnit: c.default_unit }));
    assert.equal(a, b, c.id);
  }
});

test('does not mutate its options', () => {
  const opts = Object.freeze({ dialect: Object.freeze({ asap: 'amrap' }), defaultUnit: 'kg' });
  assert.doesNotThrow(() => parseNotation('Row 3x10 60kg, asap 35', opts));
});

function checkSpans(text, s) {
  const ok = (sp, what) => assert.ok(Array.isArray(sp) && sp[0] >= 0 && sp[0] <= sp[1] && sp[1] <= text.length, `${what} span ${JSON.stringify(sp)}`);
  for (const b of s.blocks) {
    ok(b.span, 'block');
    for (const it of b.items) {
      ok(it.span, 'item');
      if (it.name) {
        ok(it.name.span, 'name');
        assert.ok(it.name.span[0] >= it.span[0] && it.name.span[1] <= it.span[1], 'name inside item');
      }
      for (const a of it.ambiguities) {
        ok(a.span, 'ambiguity');
        assert.equal(text.slice(...a.span), a.text);
      }
    }
  }
  for (const u of s.unparsed) { ok(u.span, 'unparsed'); assert.equal(text.slice(...u.span), u.text); }
}

test('spans are in range and consistent on the whole corpus', () => {
  for (const c of corpus) checkSpans(c.text, parseNotation(c.text));
});

test('never throws on junk, and keeps spans valid (seeded fuzz)', () => {
  let seed = 424242;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const parts = ['3', 'x', '5', '100', 'kg', '@', '8', '+', ',', '/', '(', ')', '\n', '-', ' ', 'squat', 'bench', 'asap', 'b.c', 'Z lato',
    'rest pause', '12+5+3', '20+20', '"', "'", '45°', '~', '?', '1km', 'ss', '4 ss', 'tutti superset da 4', 'EMOM 10', '21-15-9',
    ':', 'x lato', '17,5', 'é', '🙂', '\t', '1:30', '8-10', 'per lato', 'rec 90s', '#', 'w/', '\r\n'];
  for (let n = 0; n < 3000; n += 1) {
    let text = '';
    const len = 1 + Math.floor(rnd() * 14);
    for (let i = 0; i < len; i += 1) text += parts[Math.floor(rnd() * parts.length)] + (rnd() < 0.6 ? ' ' : '');
    const s = parseNotation(text);
    checkSpans(text, s);
    assert.equal(JSON.stringify(s), JSON.stringify(parseNotation(text)), 'deterministic');
    parseLine(text);
  }
});

test('huge input stays fast and finite', () => {
  const text = 'Squat 3x5 100kg + Row 3x10 60kg\n'.repeat(2000);
  const t0 = Date.now();
  const s = parseNotation(text);
  assert.equal(s.blocks.length, 2000);
  assert.ok(Date.now() - t0 < 5000, 'parsing 2000 lines should take well under 5 s');
});

const WORD_RE = /\p{L}{3,}/gu;
const HEADER_LINE_RE = /^\s*(?:\d+\s*ss\s*\(?|\(|\)|tutti superset da \d+|circuito.*|zirkel.*|emom.*|amrap.*|wod)\s*$/i;

test('nothing is silently dropped: every word of an exercise line is in an item, unparsed or the title', () => {
  const notes = [...Object.keys(OWNER).map(ownerText), ...corpus.filter(c => c.source !== 'owner').map(c => c.text)];
  const quiet = new Set(['and', 'the', 'rest', 'rec', 'sec', 'min', 'per', 'for', 'sets', 'set', 'with', 'mit', 'avec', 'più', 'piu', 'plus', // separators between exercises
    'supersatz', 'superset', 'biserie', 'triserie', 'runden', 'rounds', 'giri', 'serie']); // group header words
  const dropped = [];
  for (const text of notes) {
    const s = parseNotation(text);
    const kept = [
      ...s.blocks.flatMap(b => b.items.map(i => i.raw)),
      ...s.blocks.flatMap(b => b.items.map(i => i.label ?? '')), // EMOM / slot labels (odd:, min 1:, A1)
      ...s.unparsed.map(u => u.text),
      s.title ?? '',
      ...s.blocks.flatMap(b => (b.partialRound ? [text.slice(...b.partialRound.span)] : [])),
    ].join('\n').toLowerCase();
    for (const line of text.split('\n')) {
      if (HEADER_LINE_RE.test(line) || /^\s*(?:tutti|circuit|zirkel|emom|amrap|wod|fatti|\d+(?:\s*-\s*\d+)+)/i.test(line)) continue;
      for (const w of line.match(WORD_RE) ?? []) {
        if (quiet.has(w.toLowerCase())) continue;
        if (!kept.includes(w.toLowerCase())) dropped.push(`${JSON.stringify(w)} in ${JSON.stringify(line)}`);
      }
    }
  }
  assert.deepEqual(dropped, []);
});

test('no bar mass is ever inferred: loads are only what was written', () => {
  for (const t of ['Bench 3x5 20+20', 'Barra 6x 20+20 per lato', 'Squat 3x5 bar 2 plates']) {
    const s = seg(t);
    assert.equal(s.load, null, t);
  }
});

test('contract: every ambiguity carries span, text, kind, readings and a suggested id from its readings', () => {
  const allKinds = new Set(['sets_or_weight', 'dialect', 'unknown_token', 'grouping', 'unit']);
  for (const c of corpus) {
    for (const b of parseNotation(c.text).blocks) {
      for (const it of b.items) {
        for (const a of it.ambiguities) {
          assert.ok(allKinds.has(a.kind), `${c.id}: kind ${a.kind}`);
          assert.ok(a.readings.length >= 2, `${c.id}: needs readings`);
          assert.ok(a.readings.some(r => r.id === a.suggested), `${c.id}: suggested must be one of the readings`);
        }
      }
    }
  }
});

// ---------------------------------------------------------------------------
// 5. Corpus scoring
// ---------------------------------------------------------------------------

const fmt = (s) => `P=${s.precision.toFixed(3)} R=${s.recall.toFixed(3)} F1=${s.f1.toFixed(3)} `
  + `grouping=${s.groupingExact.toFixed(2)} rounds=${s.roundsAcc.toFixed(2)} continuation=${s.continuationAcc.toFixed(2)}`;

function scoreAll(filter) {
  const results = [];
  for (const c of corpus.filter(filter)) {
    const predicted = toCorpusShape(parseNotation(c.text, { defaultUnit: c.default_unit }));
    results.push({ ...scoreCase(c, predicted), id: c.id });
  }
  return results;
}

// The scoring rules were tuned on these same cases (no held-out set), so the
// thresholds below are floors against regressions, not a generalisation claim.
// The "fresh" tests above are the generalisation check.
test('corpus: owner notes, set-level F1 >= 0.95', (t) => {
  const s = summarize(scoreAll(c => c.source === 'owner'));
  t.diagnostic(`owner (${s.cases} notes): ${fmt(s)}`);
  assert.ok(s.f1 >= 0.95, `owner F1 ${s.f1}`);
  assert.equal(s.groupingExact, 1, 'every owner note must be grouped exactly');
  assert.equal(s.roundsAcc, 1);
});

test('corpus: full corpus, set-level F1 >= 0.85 with grouping and rounds', (t) => {
  const results = scoreAll(() => true);
  const s = summarize(results);
  t.diagnostic(`all (${s.cases} cases): ${fmt(s)}`);
  assert.equal(results.length, 59);
  assert.ok(s.f1 >= 0.85, `corpus F1 ${s.f1}`);
  assert.ok(s.precision >= 0.9, `corpus precision ${s.precision}`);
  assert.ok(s.groupingExact >= 0.9, `grouping exact ${s.groupingExact}`);
  assert.ok(s.roundsAcc >= 0.95, `rounds ${s.roundsAcc}`);
  assert.ok(s.continuationAcc >= 0.95, `continuation ${s.continuationAcc}`);
});

test('corpus: no single case collapses', () => {
  for (const r of scoreAll(() => true)) {
    const recall = r.tally.exp ? r.tally.tp / r.tally.exp : 1;
    assert.ok(recall >= 0.8, `${r.id} recall ${recall.toFixed(2)}`);
  }
});

test('corpus: a learned dialect never lowers the score', () => {
  const dialect = { asap: 'amrap', 'z lato': 'per_side', 'b.c': 'ez_bar', doppia: 'bilateral' };
  const base = summarize(scoreAll(() => true));
  const results = corpus.map(c => ({
    ...scoreCase(c, toCorpusShape(parseNotation(c.text, { defaultUnit: c.default_unit, dialect }))), id: c.id,
  }));
  assert.ok(summarize(results).f1 >= base.f1 - 1e-9);
});
