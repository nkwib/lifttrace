/**
 * An exercise's history: every live workout it's in, newest first, with that
 * workout's sets of it. GET /api/workout/history/:exerciseId answers with
 * this, and start_program_workout reads it for last session's weights, the
 * way the Diary's Load Workout reads that route (issue #140).
 */
import db from '../db.js';
import { linkRowNames } from './exercise-names.js';

const NAMES_EXERCISE = `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(exercises) AND json_type(exercises) = 'array' THEN exercises ELSE '[]' END) j
                           WHERE CAST(json_extract(j.value, '$.exercise_id') AS INTEGER) = ?
                              OR (COALESCE(json_extract(j.value, '$.exercise_id'), '') = ''
                                  AND json_extract(j.value, '$.exercise_name') IS NOT NULL))`;

export function exerciseHistory(userId, exerciseId) {
  // Keep rows with a candidate id or an exercise that still needs a name lookup.
  // After linking, the strict id comparison selects the requested exercise.
  const owner = userId != null ? 'user_id = ?' : 'user_id IS NULL';
  const rows = db.prepare(
    `SELECT date, exercises FROM workout_log
      WHERE ${owner} AND deleted_at IS NULL AND ${NAMES_EXERCISE}
      ORDER BY date DESC`
  ).all(...(userId != null ? [userId] : []), exerciseId);

  for (const row of rows) row.exercises = JSON.parse(row.exercises || '[]');
  // Entries logged by name only count as the library's exercise of that name (#171).
  linkRowNames(rows, userId);
  const history = [];
  for (const row of rows) {
    const exercises = row.exercises;
    const match = exercises.find(e => e?.exercise_id === exerciseId);
    if (match) {
      history.push({
        date: row.date, sets: match.sets || [], notes: match.notes,
        ...(match.set_type ? { set_type: match.set_type } : {}),
        // The unit a distance entry was shown in (issue #119).
        ...(match.distance_unit ? { distance_unit: match.distance_unit } : {}),
      });
    }
  }
  return history;
}
