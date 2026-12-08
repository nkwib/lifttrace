/**
 * workoutCsv.js — convert a completed workout into a CSV blob and
 * deliver it via download (PWA) or device storage + Share sheet (Android).
 *
 * One row per set so the file is easy to feed into a spreadsheet or any
 * analysis pipeline that expects long-format data. Unilateral exercises
 * that recorded left + right reps separately get one row each so the
 * sides aren't averaged away.
 *
 * Columns (stable order — downstream tools depend on this):
 *   date, workout, exercise, exercise_index, superset, set_index,
 *   warmup, reps, weight, weight_unit, side, rpe, completed,
 *   set_notes, exercise_notes, workout_notes, workout_duration_min,
 *   duration_sec, distance_m, calories, drop, linked_to, link_kind
 *
 * duration_sec (issue #89) is the hold time for a timed set (plank, wall
 * sit, carry) and empty for rep sets. It is appended at the end rather than
 * placed beside reps so existing spreadsheets and scripts that index
 * columns by position keep working. distance_m (in meters) and calories
 * (issue #119) follow it for the same reason, filled only on distance and
 * calorie sets.
 *
 * A hold timed per side (issue #143) is two rows, L and R, each with its
 * side's duration_sec, as split reps are.
 *
 * From a workout note: `drop` is true on a drop set (the lighter set right
 * after a working set, in the same round); `linked_to` is the
 * exercise_index of the exercise a row belongs to (a hold attached to it, a
 * change of implement) and `link_kind` says which ('hold', 'change'). Both
 * are empty otherwise. Appended last, as the columns before them were.
 *
 * `weight_unit` reflects the user's active unit preference at export
 * time (the underlying value is stored in that unit; we don't reconvert).
 */

import { isNative } from './platform.js';
import { setKind, holdSides } from './workout.js';
import { localDateStr } from './date-local.js';

function _escape(v) {
  if (v == null) return '';
  const s = String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function _row(values) {
  return values.map(_escape).join(',');
}

/**
 * @param {Object} workout — { name, date, notes, duration_min, exercises[] }
 * @param {'kg'|'lbs'} weightUnit
 * @returns {{ csv: string, filename: string }}
 */
/**
 * Third arg (optional): a Map / plain object of `{ exercise_id → library
 * load_type }`. When passed, per-exercise load_type resolves through the
 * full chain (per-instance → library → 'bilateral') and unilateral sets
 * without an explicit L/R split get emitted as two rows so the CSV
 * total matches what Statistics reports. When not passed, behavior
 * falls back to reading only `exercise.load_type` (per-instance override)
 * — matches pre-issue-#24 semantics for any caller that hasn't been
 * updated yet.
 */
const HEADER = [
  'date', 'workout', 'exercise', 'exercise_index', 'superset',
  'set_index', 'warmup', 'reps', 'weight', 'weight_unit', 'side',
  'rpe', 'completed', 'set_notes', 'exercise_notes', 'workout_notes',
  'workout_duration_min', 'duration_sec', 'distance_m', 'calories',
  'drop', 'linked_to', 'link_kind',
];

/** Data rows (no header) for one workout; see workoutToCsv for libraryLoadTypes. */
export function workoutRows(workout, weightUnit = 'lbs', libraryLoadTypes) {
  const lines = [];

  const date = workout?.date || '';
  const wName = workout?.name || '';
  const wNotes = workout?.notes || '';
  const wDur = workout?.duration_min || '';

  const _getLib = (id) => {
    if (!libraryLoadTypes || id == null) return null;
    if (typeof libraryLoadTypes.get === 'function') return libraryLoadTypes.get(id) || null;
    return libraryLoadTypes[id] || null;
  };

  const exercises = workout?.exercises || [];
  exercises.forEach((ex, exIdx) => {
    // Workout exercises store `exercise_name`; `name` is only set on library
    // rows. Reading `name` alone left this column blank in every export.
    const exName = ex.exercise_name || ex.name || '';
    const exNotes = ex.notes || '';
    const superset = ex.superset_id || '';
    // Resolve load_type through per-instance → library default →
    // 'bilateral'. Client-side per-user pref is deliberately excluded
    // from the export so shared CSVs report the shared truth.
    const loadType = ex.load_type || _getLib(ex.exercise_id) || 'bilateral';
    const parentIdx = ex.linked_to ? exercises.findIndex(e => e?.uuid === ex.linked_to) : -1;
    const linkedTo = parentIdx >= 0 ? parentIdx + 1 : '';
    const linkKind = parentIdx >= 0 ? (ex.link_kind || '') : '';
    (ex.sets || []).forEach((set, setIdx) => {
      const extra = [set.drop ? 'true' : 'false', linkedTo, linkKind];
      const push = (cols) => lines.push(_row([...cols, ...extra]));
      const kind = setKind(ex, set);
      const timed = kind !== 'reps';
      const baseCols = [
        date, wName, exName, exIdx + 1, superset, setIdx + 1,
        set.warmup ? 'true' : 'false',
      ];
      const tailCols = [
        weightUnit,
        '', // side filled per-row below
        set.rpe ?? '',
        set.completed ? 'true' : 'false',
        set.notes || '',
        exNotes,
        wNotes,
        wDur,
        kind === 'time' ? (Number(set.duration_sec) || '') : '',
        kind === 'distance' ? (Number(set.distance_m) || '') : '',
        kind === 'calories' ? (Number(set.calories) || '') : '',
      ];

      // A hold timed per side: a row for each side, as split reps.
      const sides = kind === 'time' ? holdSides(set) : null;
      if (sides) {
        const side = (sec, s) => withSide(tailCols, s).map((v, i) => (i === tailCols.length - 3 ? (sec || '') : v));
        push([...baseCols, '', set.weight ?? '', ...side(sides.l, 'L')]);
        push([...baseCols, '', set.weight ?? '', ...side(sides.r, 'R')]);
        return;
      }
      // A timed, distance or calorie set is otherwise one row: reps is left
      // empty so its seconds, meters or calories can never be summed as
      // reps.
      if (timed) {
        push([...baseCols, '', set.weight ?? '', ...tailCols]);
        return;
      }
      // Unilateral split: emit one row per side so neither L nor R is lost.
      const isSplit = (set.reps_l != null || set.reps_r != null);
      if (isSplit) {
        if (set.reps_l != null) {
          push([...baseCols, set.reps_l ?? '', set.weight ?? '', ...withSide(tailCols, 'L')]);
        }
        if (set.reps_r != null) {
          push([...baseCols, set.reps_r ?? '', set.weight ?? '', ...withSide(tailCols, 'R')]);
        }
      } else if (loadType === 'unilateral' && set.reps != null) {
        // Load-type-driven expansion: an alternating set logged as a
        // single `reps` value represents `reps` per side (5+5, not just
        // 5 total). Emit two rows so downstream totals reconcile with
        // Statistics' volume math.
        push([...baseCols, set.reps ?? '', set.weight ?? '', ...withSide(tailCols, 'L')]);
        push([...baseCols, set.reps ?? '', set.weight ?? '', ...withSide(tailCols, 'R')]);
      } else {
        push([...baseCols, set.reps ?? '', set.weight ?? '', ...tailCols]);
      }
    });
  });

  return lines;
}

export function workoutToCsv(workout, weightUnit = 'lbs', libraryLoadTypes) {
  const date = workout?.date || '';
  const wName = workout?.name || '';
  const lines = [_row(HEADER), ...workoutRows(workout, weightUnit, libraryLoadTypes)];
  const csv = lines.join('\r\n') + '\r\n';
  const safeName = (wName || 'workout').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'workout';
  const filename = `lifttrace-${date || 'untitled'}-${safeName}.csv`;
  return { csv, filename };
}

/**
 * Many workouts, one header. Rows keep the order given. Empty list is the
 * header only. Same-date workouts are told apart by the workout column.
 * workout_duration_min is the stored duration_min, which can differ from
 * the value WorkoutSummary derives from set timestamps for single export.
 */
export function workoutsToCsv(workouts, weightUnit = 'lbs', libraryLoadTypes) {
  const lines = [_row(HEADER)];
  for (const w of workouts || []) lines.push(...workoutRows(w, weightUnit, libraryLoadTypes));
  return lines.join('\r\n') + '\r\n';
}

function withSide(tail, side) {
  const copy = [...tail];
  copy[1] = side;
  return copy;
}

/**
 * Library load_type per exercise id (alternating, per-side, ...) so a single
 * `reps` value on an alternating exercise expands to L + R rows. Non-fatal:
 * on failure warns and returns null (export falls back to logged data only).
 * The list endpoint omits soft-deleted exercises and disabled catalogs, so
 * workouts referencing those keep the bilateral fallback.
 */
export async function loadLibraryLoadTypes(api) {
  try {
    const map = new Map();
    for (const e of (await api.getExercises()) || []) {
      if (e?.id != null && e.load_type) map.set(e.id, e.load_type);
    }
    return map;
  } catch (err) {
    console.warn('CSV export: could not load library load types', err);
    return null;
  }
}

/**
 * Deliver the CSV to the user — direct download on PWA, write-to-device +
 * Share intent on Android (so they can pipe it into Drive / email / a
 * file manager from the system sheet).
 */
export async function exportWorkoutCsv(workout, weightUnit = 'lbs', libraryLoadTypes) {
  const { csv, filename } = workoutToCsv(workout, weightUnit, libraryLoadTypes);
  return deliverCsv(csv, filename, 'LiftTrace workout', 'Save workout CSV');
}

export async function exportAllWorkoutsCsv(workouts, weightUnit = 'lbs', libraryLoadTypes) {
  const csv = workoutsToCsv(workouts, weightUnit, libraryLoadTypes);
  const filename = `lifttrace-workouts-${localDateStr()}.csv`;
  return deliverCsv(csv, filename, 'LiftTrace workouts', 'Save workouts CSV');
}

async function deliverCsv(csv, filename, shareTitle, dialogTitle) {
  if (isNative) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const dir = 'lifttrace-exports';
    try { await Filesystem.mkdir({ path: dir, directory: Directory.Cache, recursive: true }); } catch {}
    const path = `${dir}/${filename}`;
    const writeRes = await Filesystem.writeFile({
      path,
      data: csv,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({
        title: shareTitle,
        text: filename,
        url: writeRes?.uri,
        dialogTitle,
      });
    } catch {
      // User dismissed the share sheet — the file is still on device.
    }
    return;
  }

  // PWA: trigger a direct download via a synthetic <a>.
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoke after the click handler is done.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
