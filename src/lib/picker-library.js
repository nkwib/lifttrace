import { fmtSetLabel, setKind } from './workout.js';
import { nameKey, pickerRows } from './catalog/picker.js';

export { nameKey };

// Rows come lean and grouped from GET /api/exercises?view=picker, or full
// (an exercise made here, an older server): pickerRows takes both.
export function pickerLibrary(exercises) {
  const byId = new Map();
  const rows = pickerRows(exercises).map(row => ({ ...row, searchNames: new Set([row.name, ...row.names].map(nameKey)) }));
  for (const row of rows) for (const id of row.ids) byId.set(String(id), row);
  return { rows, byId };
}

/**
 * Rows whose name (any language, any alias) has every word of the query,
 * best match first: the whole name, then a name starting with the query,
 * then every word starting a word of the name, then anywhere. "lat" finds
 * Lat machine before Flat bench. Ties keep the library's order.
 */
export function searchLibrary(rows, query) {
  const q = nameKey(query);
  const tokens = q.split(' ');
  const wordStart = tokens.map(t => new RegExp('(?:^|[^a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const ranked = [];
  for (const row of rows) {
    let best = 4;
    for (const name of row.searchNames) {
      if (!tokens.every(t => name.includes(t))) continue;
      const rank = name === q ? 0 : name.startsWith(q) ? 1 : wordStart.every(re => re.test(name)) ? 2 : 3;
      if (rank < best) best = rank;
      if (!best) break;
    }
    if (best < 4) ranked.push({ row, best });
  }
  return ranked.sort((a, b) => a.best - b.best).map(r => r.row);
}

export function recentExercises(library, workouts, unit, locale, now = new Date()) {
  const result = new Map();
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  for (const workout of workouts) {
    for (const entry of workout.exercises || []) {
      const row = library.byId.get(String(entry.exercise_id));
      const sets = (entry.sets || []).filter(s => s.completed && !s.warmup);
      if (!row || result.has(row) || !sets.length) continue;
      const runs = [];
      for (const s of sets) {
        const label = setKind(entry, s) === 'reps'
          ? (s.reps_l != null || s.reps_r != null ? [s.reps_l, s.reps_r].join('+') : String(s.reps ?? ''))
            + (s.weight ? ' @ ' + s.weight + ' ' + unit : '')
          : fmtSetLabel(entry, s, entry.distance_unit);
        if (runs.at(-1)?.label === label) runs.at(-1).count++;
        else runs.push({ label, count: 1 });
      }
      const date = Date.parse(workout.date);
      const summary = runs.map(({ count, label }) => count > 1 ? count + ' × ' + label : label).join(', ');
      result.set(row, Number.isFinite(date) ? summary + ' · ' + relative.format(Math.round((date - day) / 86400000), 'day') : summary);
      if (result.size === 6) return result;
    }
  }
  return result;
}
