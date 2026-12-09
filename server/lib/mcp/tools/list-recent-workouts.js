/**
 * MCP tool: list_recent_workouts
 *
 * Summaries of the most recent logged workouts. Mirrors
 * GET /api/workout/recent — same table, same deleted_at filter,
 * condensed to what an agent needs for a quick overview rather than
 * the full exercises/sets payload get_workout returns.
 */
import { z } from 'zod';
import db from '../../../db.js';
import { exerciseVolume } from '../../volume.js';
import { libraryLoadTypes } from '../../library.js';
import { DATE_RE, toolResult, toolError, validateDateRange, clampLimit } from '../_util.js';

const MAX_LIMIT = 50;

/**
 * Core lookup, shared by the MCP tool below and the public REST API
 * (issue #77) at GET /api/v1/workouts/recent. `limit` is clamped here (not left
 * to zod's schema validation, which only runs on the MCP path) so both
 * callers get identical behavior for an out-of-range value.
 */
export function listRecentWorkoutsCore(userId, { limit, start, end } = {}) {
  const n = clampLimit(limit, 10, MAX_LIMIT);
  const rangeError = validateDateRange(start, end);
  if (rangeError) throw new Error(rangeError);
  const conditions = ['user_id = ?'];
  const params = [userId];
  if (start != null) {
    conditions.push('date >= ?');
    params.push(start);
  }
  if (end != null) {
    conditions.push('date <= ?');
    params.push(end);
  }
  const rows = db.prepare(
    `SELECT * FROM workout_log WHERE deleted_at IS NULL AND ${conditions.join(' AND ')} ORDER BY date DESC, session_seq DESC, id DESC LIMIT ?`
  ).all(...params, n);

  const parsed = rows.map(r => JSON.parse(r.exercises || '[]'));
  const loadTypes = libraryLoadTypes(parsed.flat().map(ex => Number(ex?.exercise_id)).filter(Boolean));
  const workouts = rows.map((r, i) => {
    const exercises = parsed[i];
    const totalVolume = exercises.reduce((sum, ex) => sum + exerciseVolume(ex, loadTypes.get(Number(ex?.exercise_id))), 0);
    return {
      workout_id: r.id,
      date: r.date,
      session_seq: r.session_seq || 0,
      name: r.name || null,
      completed: !!r.completed,
      exercise_count: exercises.length,
      total_volume: Math.round(totalVolume),
    };
  });
  return { workouts, count: workouts.length };
}

export function registerListRecentWorkouts(server, { userId }) {
  server.registerTool(
    'list_recent_workouts',
    {
      title: 'List Recent Workouts',
      description:
        'List the most recent logged workouts (most recent first), each with ' +
        'its workout_id (what log_set takes), date, session_seq (0 for the first or only session of a day, higher ' +
        'for later same-day sessions), name, exercise count, and total volume. Use get_workout ' +
        'for the full per-set detail of one specific day. Optional inclusive ' +
        'start/end YYYY-MM-DD bounds filter the history; omitted bounds are open.',
      inputSchema: {
        limit: z.number().int().positive().max(MAX_LIMIT).optional(),
        start: z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
        end: z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
      },
    },
    async ({ limit, start, end }) => {
      try {
        return toolResult(listRecentWorkoutsCore(userId, { limit, start, end }));
      } catch (e) {
        return toolError(e.message);
      }
    }
  );
}
