import { foldText } from './search-text.js';
import { fmtSetLabel, setKind } from './workout.js';

export const nameKey = text => foldText(text).trim().replace(/\s+/g, ' ');

// Keep all source IDs addressable: history and favorites can point at a
// different source row from the one displayed in the library.
export function pickerLibrary(exercises) {
  const groups = new Map(), byId = new Map();
  for (const ex of exercises) {
    const key = ex.canonical_uuid || nameKey(ex.name);
    let row = groups.get(key);
    if (!row) {
      row = { ...ex, searchNames: new Set() };
      groups.set(key, row);
    }
    for (const name of [ex.name, ...(ex.names || []), ...(ex.aliases || [])]) {
      const text = typeof name === 'string' ? name : name?.text;
      if (text) row.searchNames.add(nameKey(text));
    }
    byId.set(String(ex.id), row);
  }
  return { rows: [...groups.values()], byId };
}

export function searchLibrary(rows, query) {
  const tokens = nameKey(query).split(' ');
  return rows.filter(row => [...row.searchNames].some(name => tokens.every(t => name.includes(t))));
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
