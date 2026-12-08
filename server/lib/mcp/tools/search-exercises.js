import { normalizedRow, normalizationQuery } from '../../../../src/lib/catalog/normalized.js';
/**
 * MCP tool: search_exercises
 *
 * Search the exercise catalog by name. Simplified subset of
 * GET /api/exercises: same deleted_at / is_global / created_by
 * filtering, but skips the disabled-catalog-source exclusion the
 * picker UI applies — a niche display preference, not a correctness
 * concern for an agent trying to find an exercise_id to log against.
 */
import { aliasMatch } from '../../../../src/lib/catalog/names.js';
import { z } from 'zod';
import db from '../../../db.js';
import { toolResult, clampLimit } from '../_util.js';
import { foldText } from '../../search-text.js';

const MAX_LIMIT = 25;

/**
 * Core lookup, shared by the MCP tool below and the public REST API
 * (issue #77) at GET /api/v1/exercises.
 */
export function searchExercisesCore(userId, { query, limit } = {}) {
  const n = clampLimit(limit, 10, MAX_LIMIT);
  const folded = foldText(query);
  const rows = db.prepare(
    `SELECT id, name, category, equipment, load_type, set_type FROM exercises
      WHERE deleted_at IS NULL AND (fold(name) LIKE ? OR ${aliasMatch}) AND (is_global = 1 OR created_by = ?)
      ORDER BY (fold(name) = ?) DESC, (fold(name) LIKE ?) DESC, name ASC, id ASC LIMIT ?`
  ).all(`%${folded}%`, userId, `%${folded}%`, userId, folded, `${folded}%`, n);
  const canonical = new Map(db.prepare(normalizationQuery).all(JSON.stringify(rows.map(r => r.id))).map(c => [c.exercise_id,c]));
  const exercises = rows.map(row => normalizedRow({...row,equipment:JSON.parse(row.equipment || '[]')},canonical.get(row.id))).map(r => ({
    exercise_id: r.id,
    name: r.name,
    category: r.category || null,
    equipment: r.equipment,
    load_type: r.load_type || null,
    set_type: r.set_type || null,
  }));
  return { exercises, count: exercises.length };
}

export function registerSearchExercises(server, { userId }) {
  server.registerTool(
    'search_exercises',
    {
      title: 'Search Exercises',
      description:
        'Search the exercise catalog by name (case-insensitive substring ' +
        'match, exact name first, then prefix). Returns exercise_id, name, category, equipment, and ' +
        'load_type and set_type for each match (set_type "time" means log ' +
        'duration_sec rather than reps, "distance" distance_m in meters, ' +
        '"calories" calories). exercise_id is what log_set expects.',
      inputSchema: {
        query: z.string().min(1).max(200),
        limit: z.number().int().positive().max(MAX_LIMIT).optional(),
      },
    },
    async ({ query, limit }) => toolResult(searchExercisesCore(userId, { query, limit }))
  );
}
