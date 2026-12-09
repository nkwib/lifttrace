/**
 * MCP tool: get_exercise_progress
 *
 * Per-session progress for one exercise over a date range: max weight,
 * total volume, set count, and average RPE (when logged). Same
 * computation as GET /api/stats/progress/:exerciseId. Resolves the
 * exercise by NAME since an agent thinks in names, not internal ids: an
 * exact (case/accent-insensitive) name wins, else a substring match
 * against the catalog; ambiguous partial matches are returned as a
 * disambiguation list instead of guessing. exercise_id skips name
 * resolution.
 */
import { z } from 'zod';
import db from '../../../db.js';
import { setVolume, isTimedSet, isRepSet, setKind } from '../../volume.js';
import { libraryLoadType } from '../../library.js';
import { DATE_RE, resolveDateRange, toolResult, toolError, validateDateRange } from '../_util.js';
import { foldText } from '../../search-text.js';
import { linkRowNames } from '../../exercise-names.js';

/**
 * Core lookup, shared by the MCP tool below and the public REST API
 * (issue #77) at GET /api/v1/exercises/:name/progress. Throws for
 * genuine errors (bad dates, no match); an ambiguous-name match is a
 * normal, successful return, not an error, since the caller still gets
 * something actionable (the candidate list) back.
 */
export function getExerciseProgressCore(userId, { exercise_name, exercise_id, start, end } = {}) {
  const { start: rangeStart, end: rangeEnd } = resolveDateRange(start, end, 90, userId);
  const rangeError = validateDateRange(rangeStart, rangeEnd);
  if (rangeError) throw new Error(rangeError);

  let exercise;
  if (exercise_id != null) {
    exercise = db.prepare(
      `SELECT id, name, load_type FROM exercises WHERE id = ? AND deleted_at IS NULL AND (is_global = 1 OR created_by = ?)`
    ).get(Number(exercise_id), userId);
    if (!exercise) throw new Error(`No exercise with id ${exercise_id} found in the catalog.`);
  } else {
    if (!exercise_name) throw new Error('exercise_name or exercise_id is required.');
    const folded = foldText(exercise_name);
    // Exact name first, so "Squat" never dead-ends behind "Front Squat".
    // Duplicates: the caller's own row, then the lowest id.
    exercise = db.prepare(
      `SELECT id, name, load_type FROM exercises WHERE deleted_at IS NULL AND fold(name) = ? AND (is_global = 1 OR created_by = ?)
        ORDER BY COALESCE(created_by = ?, 0) DESC, id ASC LIMIT 1`
    ).get(folded, userId, userId);
    if (!exercise) {
      const matches = db.prepare(
        `SELECT id, name, load_type FROM exercises WHERE deleted_at IS NULL AND fold(name) LIKE ? AND (is_global = 1 OR created_by = ?) ORDER BY name ASC, id ASC LIMIT 10`
      ).all(`%${folded}%`, userId);
      if (matches.length === 0) {
        throw new Error(`No exercise matching '${exercise_name}' found in the catalog.`);
      }
      if (matches.length > 1) {
        return {
          ambiguous: true,
          message: `Multiple exercises match '${exercise_name}'; call again with an exact name or an exercise_id.`,
          candidates: matches.map(m => m.name),
          candidate_exercises: matches.map(m => ({ exercise_id: m.id, name: m.name })),
        };
      }
      exercise = matches[0];
    }
  }

  const conditions = ['deleted_at IS NULL'];
  const params = [userId];
  if (rangeStart != null) {
    conditions.push('date >= ?');
    params.push(rangeStart);
  }
  if (rangeEnd != null) {
    conditions.push('date <= ?');
    params.push(rangeEnd);
  }
  const rows = db.prepare(
    `SELECT date, exercises FROM workout_log WHERE user_id = ? AND ${conditions.join(' AND ')}
      AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(exercises) AND json_type(exercises) = 'array' THEN exercises ELSE '[]' END) j
                  WHERE CAST(json_extract(j.value, '$.exercise_id') AS INTEGER) = ?
                     OR (COALESCE(json_extract(j.value, '$.exercise_id'), '') = ''
                         AND json_extract(j.value, '$.exercise_name') IS NOT NULL))
      ORDER BY date ASC`
  ).all(...params, exercise.id);

  for (const row of rows) row.exercises = JSON.parse(row.exercises || '[]');
  linkRowNames(rows, userId); // name-only exercises (#171)
  const libLoadType = libraryLoadType(exercise.id);
  const progress = [];
  for (const row of rows) {
    const ex = row.exercises.find(e => Number(e?.exercise_id) === Number(exercise.id));
    if (!ex) continue;
    // Same split as GET /api/stats/progress (issue #89): timed sets report
    // the longest hold whatever the load; rep sets still need weight.
    const working = (ex.sets || []).filter(s => s.completed && !s.warmup);
    // Distance and calorie sets (issue #119): the longest distance in
    // meters and the most calories in one set.
    const timedSets = working.filter(s => isTimedSet(ex, s) && Number(s.duration_sec) > 0);
    const distanceSets = working.filter(s => setKind(ex, s) === 'distance' && Number(s.distance_m) > 0);
    const calorieSets = working.filter(s => setKind(ex, s) === 'calories' && Number(s.calories) > 0);
    const repSets = working.filter(s => isRepSet(ex, s) && s.weight > 0);
    const completedSets = [...repSets, ...timedSets, ...distanceSets, ...calorieSets];
    if (!completedSets.length) continue;
    const maxWeight = repSets.length ? Math.max(...repSets.map(s => s.weight)) : 0;
    const maxDuration = timedSets.length ? Math.max(...timedSets.map(s => Number(s.duration_sec))) : 0;
    const maxDistance = distanceSets.length ? Math.max(...distanceSets.map(s => Number(s.distance_m))) : 0;
    const maxCalories = calorieSets.length ? Math.max(...calorieSets.map(s => Number(s.calories))) : 0;
    const loadType = ex.load_type || libLoadType || 'bilateral';
    const totalVolume = repSets.reduce((sum, s) => sum + setVolume(s, loadType), 0);
    const rpeValues = completedSets
      .map(s => parseFloat(s.rpe))
      .filter(n => Number.isFinite(n) && n > 0);
    const avgRpe = rpeValues.length
      ? Math.round((rpeValues.reduce((a, b) => a + b, 0) / rpeValues.length) * 10) / 10
      : null;
    progress.push({ date: row.date, maxWeight, max_duration_sec: maxDuration, max_distance_m: maxDistance, max_calories: maxCalories, totalVolume: Math.round(totalVolume), sets: completedSets.length, avgRpe });
  }
  return { exercise_id: exercise.id, exercise_name: exercise.name, start: rangeStart, end: rangeEnd, progress };
}

export function registerGetExerciseProgress(server, { userId }) {
  server.registerTool(
    'get_exercise_progress',
    {
      title: 'Get Exercise Progress',
      description:
        'Per-session progress for one exercise over a date range: max weight, ' +
        'total volume, working-set count, and average RPE when logged, plus ' +
        'max_duration_sec, max_distance_m and max_calories for timed, distance ' +
        'and calorie exercises. Pass ' +
        'the exercise by name (an exact case-insensitive name wins, otherwise ' +
        'substring match; several partial matches return candidates with ' +
        'exercise_ids) or by exercise_id. Range ' +
        "defaults to the last 90 days ending today in the account's timezone when " +
        'both bounds are omitted; a supplied bound leaves the other side open.',
      inputSchema: {
        exercise_name: z.string().min(1).max(200).optional(),
        exercise_id: z.number().int().positive().optional(),
        start: z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
        end:   z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
      },
    },
    async ({ exercise_name, exercise_id, start, end }) => {
      try {
        return toolResult(getExerciseProgressCore(userId, { exercise_name, exercise_id, start, end }));
      } catch (e) {
        return toolError(e.message);
      }
    }
  );
}
