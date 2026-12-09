import db from '../db.js';
import { libraryQuery, libraryEntry } from '../../src/lib/catalog/normalized.js';

// What the library says about an exercise, an applied pack included: muscles,
// category and load type, by id. Statistics, the scheduler and the MCP tools
// read it here so they count what the app shows.
export const library = (where = '', ...args) =>
  new Map(db.prepare(libraryQuery + where).all(...args).map(r => [r.id, libraryEntry(r)]));

export const libraryLoadType = id => library(' WHERE e.id = ?', id).get(id)?.load_type || null;

export function libraryLoadTypes(ids) {
  const map = new Map();
  if (!ids.length) return map;
  for (const [id, e] of library(' WHERE e.id IN (SELECT value FROM json_each(?))', JSON.stringify([...new Set(ids)])))
    if (e.load_type) map.set(id, e.load_type);
  return map;
}
