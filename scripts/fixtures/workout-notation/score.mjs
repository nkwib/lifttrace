/**
 * Scoring helpers for the workout-notation corpus (corpus.json).
 *
 * `toCorpusShape(session)` turns the parser's neutral Session into the
 * corpus' `expected` shape: rounds expanded into explicit sets, the block
 * style mapped to the corpus' `circuit` kind. It lives next to the tests, not
 * in src/lib, because the app does not need it.
 *
 * Scoring follows the corpus README: items are aligned by text overlap, each
 * aligned item becomes a bag of facts (set index, field, value), and
 * precision / recall / F1 are micro-averaged. Not scored: `bodyweight`
 * (it follows from the exercise, which the parser does not identify),
 * `notes` and exercise identity.
 */

const FIELDS = ['reps', 'reps_approx', 'amrap', 'weight', 'unit', 'load_note', 'duration_s', 'distance_m', 'rpe'];
const CIRCUIT_STYLES = new Set(['circuit', 'emom', 'amrap', 'wod']);

const normNote = (s) => String(s).toLowerCase().replace(/[\s.]/g, '');

/** One neutral Segment (plus the block's rounds) -> the corpus' explicit sets. */
function expandSegment(seg, block, item) {
  const n = seg.perSet ? seg.perSet.length : (seg.sets ?? block.rounds ?? 1);
  const sets = [];
  for (let k = 0; k < n; k += 1) {
    const e = seg.perSet ? seg.perSet[k] : {};
    const reps = e.reps ?? seg.reps ?? (seg.repsRange ? seg.repsRange[0] : null);
    const amrap = e.amrap ?? (!seg.perSet && seg.kind === 'amrap');
    const load = e.load ?? seg.load;
    const unit = e.unit ?? (seg.unitWritten && load != null ? seg.unit : null);
    let loadNote = seg.loadRaw;
    if (!loadNote && item.tails.includes('ez_bar') && /\.?b\.c/i.test(item.raw)) loadNote = 'b.c';
    sets.push({
      reps: reps ?? null,
      reps_approx: !!(seg.approx || seg.repsRange),
      amrap: !!amrap,
      weight: load ?? null,
      unit: load != null ? unit : null,
      load_note: loadNote ?? null,
      duration_s: e.seconds ?? seg.seconds ?? null,
      distance_m: seg.meters ?? null,
      rpe: e.rpe ?? seg.rpe ?? null,
    });
  }
  return sets;
}

/** The unfinished last round of an AMRAP gives the items it reached one more set. */
function addPartialRound(block, expanded) {
  const p = block.partialRound;
  if (!p) return;
  let left = p.reps;
  for (const sets of expanded) {
    if (left <= 0) break;
    const last = sets[sets.length - 1];
    if (!last || last.reps == null) continue;
    const reps = Math.min(last.reps, left);
    sets.push({ ...last, reps });
    left -= reps;
  }
}

export function toCorpusShape(session) {
  return {
    title: session.title,
    blocks: session.blocks.map((block) => {
      const kind = CIRCUIT_STYLES.has(block.style) ? 'circuit' : block.kind;
      const expanded = block.items.map(item => item.segments.flatMap(seg => expandSegment(seg, block, item)));
      addPartialRound(block, expanded);
      return {
        kind,
        rounds: kind === 'superset' || kind === 'circuit' ? block.rounds : null,
        items: block.items.map((item, i) => ({
          raw: item.raw,
          span: item.span,
          exercise: { text: item.name ? item.name.text : null },
          continuation: item.continuation,
          per_side: item.perSide,
          sets: expanded[i],
        })),
      };
    }),
    unparsed: session.unparsed.map(u => u.text),
  };
}

// ---- scoring --------------------------------------------------------------

/** Expected items with char spans found by searching their raw text in order. */
function withSpans(expected, text) {
  let cursor = 0;
  return expected.blocks.map(b => ({
    ...b,
    items: b.items.map((it) => {
      let at = text.indexOf(it.raw, cursor);
      if (at < 0) at = text.indexOf(it.raw);
      if (at >= 0) cursor = at + 1;
      return { ...it, span: [at, at + it.raw.length] };
    }),
  }));
}

const flat = (blocks) => blocks.flatMap((b, bi) => b.items.map(it => ({ ...it, block: bi })));

function overlap(a, b) {
  const lo = Math.max(a[0], b[0]);
  const hi = Math.min(a[1], b[1]);
  const o = Math.max(0, hi - lo);
  const min = Math.min(a[1] - a[0], b[1] - b[0]);
  return min > 0 ? o / min : 0;
}

/** LCS alignment of expected and predicted items by span overlap (>= 0.5). */
function align(exp, pred) {
  const dp = Array.from({ length: exp.length + 1 }, () => new Array(pred.length + 1).fill(0));
  const ok = (i, j) => overlap(exp[i].span, pred[j].span) >= 0.5;
  for (let i = exp.length - 1; i >= 0; i -= 1) {
    for (let j = pred.length - 1; j >= 0; j -= 1) {
      dp[i][j] = ok(i, j) ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < exp.length && j < pred.length) {
    if (ok(i, j) && dp[i][j] === 1 + dp[i + 1][j + 1]) { pairs.push([i, j]); i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
    else j += 1;
  }
  return pairs;
}

function facts(item) {
  const out = [];
  item.sets.forEach((s, k) => {
    for (const f of FIELDS) {
      const v = s[f];
      if (v == null || v === false) continue;
      out.push([`${k}.${f}`, f === 'load_note' ? normNote(v) : (typeof v === 'number' ? Math.round(v * 100) / 100 : v)]);
    }
  });
  if (item.per_side) out.push(['per_side', true]);
  return out;
}

const key = ([k, v]) => `${k}=${v}`;

function newTally() { return { tp: 0, pred: 0, exp: 0, byField: {} }; }

function add(tally, field, tp, pred, exp) {
  tally.tp += tp; tally.pred += pred; tally.exp += exp;
  const f = (tally.byField[field] ||= { tp: 0, pred: 0, exp: 0 });
  f.tp += tp; f.pred += pred; f.exp += exp;
}

function compareFacts(tally, expFacts, predFacts) {
  const pool = new Map();
  for (const f of expFacts) pool.set(key(f), (pool.get(key(f)) || 0) + 1);
  const fieldOf = (f) => f[0].split('.').pop();
  const seen = new Map();
  for (const f of predFacts) {
    const k = key(f);
    const hit = (pool.get(k) || 0) > 0;
    if (hit) pool.set(k, pool.get(k) - 1);
    add(tally, fieldOf(f), hit ? 1 : 0, 1, 0);
    seen.set(k, true);
  }
  for (const f of expFacts) add(tally, fieldOf(f), 0, 0, 1);
}

export const prf = (t) => {
  const p = t.pred ? t.tp / t.pred : 1;
  const r = t.exp ? t.tp / t.exp : 1;
  return { precision: p, recall: r, f1: p + r ? (2 * p * r) / (p + r) : 0 };
};

const sig = (blocks) => JSON.stringify(blocks.map(b => [b.kind, b.rounds ?? null, b.items.length]));

/** Scores one case. `predicted` is toCorpusShape(parseNotation(case.text)). */
export function scoreCase(c, predicted) {
  const exp = withSpans(c.expected, c.text);
  const expItems = flat(exp);
  const predItems = flat(predicted.blocks);
  const pairs = align(expItems, predItems);
  const tally = newTally();
  const matchedE = new Set();
  const matchedP = new Set();
  let contTotal = 0;
  let contOk = 0;
  let roundsTotal = 0;
  let roundsOk = 0;
  for (const [i, j] of pairs) {
    matchedE.add(i); matchedP.add(j);
    compareFacts(tally, facts(expItems[i]), facts(predItems[j]));
    contTotal += 1;
    if (expItems[i].continuation === predItems[j].continuation) contOk += 1;
  }
  expItems.forEach((it, i) => { if (!matchedE.has(i)) for (const f of facts(it)) add(tally, f[0].split('.').pop(), 0, 0, 1); });
  predItems.forEach((it, j) => { if (!matchedP.has(j)) for (const f of facts(it)) add(tally, f[0].split('.').pop(), 0, 1, 0); });
  // rounds: expected superset/circuit blocks, matched through their first aligned item
  for (const [i, j] of pairs) {
    const eb = exp[expItems[i].block];
    if ((eb.kind === 'superset' || eb.kind === 'circuit') && eb.items[0].span[0] === expItems[i].span[0]) {
      roundsTotal += 1;
      if ((predicted.blocks[predItems[j].block].rounds ?? null) === (eb.rounds ?? null)) roundsOk += 1;
    }
  }
  return {
    tally,
    groupingExact: sig(exp) === sig(predicted.blocks),
    cont: [contOk, contTotal],
    rounds: [roundsOk, roundsTotal],
    unmatched: { expected: expItems.length - matchedE.size, predicted: predItems.length - matchedP.size },
  };
}

/** Micro-averages case scores. */
export function summarize(results) {
  const total = newTally();
  let grouping = 0;
  let cont = [0, 0];
  let rounds = [0, 0];
  for (const r of results) {
    total.tp += r.tally.tp; total.pred += r.tally.pred; total.exp += r.tally.exp;
    for (const [f, t] of Object.entries(r.tally.byField)) {
      const x = (total.byField[f] ||= { tp: 0, pred: 0, exp: 0 });
      x.tp += t.tp; x.pred += t.pred; x.exp += t.exp;
    }
    if (r.groupingExact) grouping += 1;
    cont = [cont[0] + r.cont[0], cont[1] + r.cont[1]];
    rounds = [rounds[0] + r.rounds[0], rounds[1] + r.rounds[1]];
  }
  const fields = {};
  for (const [f, t] of Object.entries(total.byField)) fields[f] = prf(t);
  return {
    cases: results.length,
    ...prf(total),
    groupingExact: results.length ? grouping / results.length : 1,
    roundsAcc: rounds[1] ? rounds[0] / rounds[1] : 1,
    continuationAcc: cont[1] ? cont[0] / cont[1] : 1,
    fields,
  };
}
