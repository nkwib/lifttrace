/**
 * note-review.js: the "Check" chip on a diary entry that came from a note and
 * was added while a question was still open (an amber: a name read as its
 * best candidate, a "15x8" read the suggested way). The plan builder stores
 * the question and every answer, worked out, on the entry as `review`
 * (note-plan.js reviewOf); this module applies an answer to the day's
 * entries, without the parser.
 *
 *   review = { text, asks: [{ kind, text, numbers?, chosen, options, block? }] }
 *
 * Pure: takes the day's entries, returns new ones (the caller saves them).
 */

/** The entries with `uuid`'s question `askIndex` answered with `optionId`. */
export function answerReview(entries, uuid, askIndex, optionId) {
  const list = entries || [];
  const at = list.findIndex(e => e?.uuid === uuid);
  const entry = list[at];
  const ask = entry?.review?.asks?.[askIndex];
  if (!ask) return list;
  const option = ask.options?.find(o => String(o.id) === String(optionId));
  if (!option) return list;
  let next = list.slice();
  const rest = entry.review.asks.filter((_, i) => i !== askIndex);
  const review = rest.length ? { ...entry.review, asks: rest } : null;
  let changed = withReview(entry, review);

  if (ask.kind === 'name') {
    // The entry and the rows linked to it (its hold, a change of implement) are the same exercise.
    const rename = (e) => ({ ...e, exercise_id: option.id, exercise_name: option.name });
    changed = rename(changed);
    next = next.map(e => (e?.linked_to === uuid ? rename(e) : e));
  } else if (ask.kind === 'grouping') {
    next[at] = changed;
    return regroup(next, ask.block || [uuid], option.id === 'separate');
  } else if (option.sets) {
    changed = { ...changed, sets: keepDone(entry.sets, option.sets), target_sets: option.target_sets,
      target_reps: option.target_reps, target_weight: option.target_weight };
    if (option.target_duration != null) changed.target_duration = option.target_duration;
    // "60s" read as seconds makes a timed set; back as a load, a reps one again.
    if (option.set_type) {
      if (option.set_type !== 'reps') changed.set_type = option.set_type;
      else { delete changed.set_type; if (option.target_duration == null) delete changed.target_duration; }
    }
    // What a reading put in the notes ("24\"", "60 s") follows the answer, unless the notes were edited since.
    const was = ask.options.find(o => String(o.id) === String(ask.chosen));
    if (option.notes != null && was && (entry.notes || '') === (was.notes || '')) changed.notes = option.notes;
    let i = 0;
    next = next.map(e => {
      if (e?.linked_to !== uuid) return e;
      const sets = option.linked?.[i++];
      return sets ? { ...e, sets: keepDone(e.sets, sets) } : e;
    });
    // An answer can change how many rounds there are; the other open questions were worked out for the old one.
    if (changed.review) {
      changed = withReview(changed, { ...changed.review, asks: changed.review.asks.filter(a => a.kind === 'name' || a.kind === 'grouping') });
    }
  }
  next[at] = changed;
  return next;
}

/** The entries with `uuid`'s question `askIndex` closed, keeping the answer it went in with (and any edits since). */
export function keepReview(entries, uuid, askIndex) {
  return (entries || []).map(e => (e?.uuid === uuid && e.review
    ? withReview(e, { ...e.review, asks: e.review.asks.filter((_, i) => i !== askIndex) })
    : e));
}

/** The entries with `uuid`'s questions closed as they are ("looks right"). */
export function dismissReview(entries, uuid) {
  return (entries || []).map(e => (e?.uuid === uuid ? withReview(e, null) : e));
}

function withReview(entry, review) {
  const { review: _, ...rest } = entry;
  return review && review.asks?.length ? { ...rest, review } : rest;
}

// Sets already done stay as they were: an answer re-plans what is left, never what was lifted.
function keepDone(before, after) {
  const done = (before || []).map(s => (s?.completed ? s : null));
  return after.map((s, i) => done[i] || { ...s });
}

/**
 * The block's entries as one superset, or each exercise on its own with only
 * the rows linked to it (the plan's "separate" reading).
 */
function regroup(entries, uuids, separate) {
  const inBlock = new Set(uuids);
  const members = entries.filter(e => inBlock.has(e?.uuid));
  if (!members.length) return entries;
  const groups = separate
    ? members.reduce((g, e) => { if (!e.linked_to || !g.length) g.push([e]); else g[g.length - 1].push(e); return g; }, [])
    : [members];
  const patch = new Map();
  for (const g of groups) {
    const id = g.length > 1 ? Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : null;
    g.forEach((e, i) => patch.set(e.uuid, id
      ? { superset_id: id, superset_size: g.length, superset_position: i }
      : { superset_id: undefined, superset_size: undefined, superset_position: undefined }));
  }
  return entries.map(e => (patch.has(e?.uuid) ? { ...e, ...patch.get(e.uuid) } : e));
}
