import db from '../db.js';
import { logger } from '../logger.js';
import { fetchWgerRows } from '../../src/lib/exercise-sources/wger.js';

import { wgerMetadata } from '../../src/lib/catalog/wger-import.js';

export async function seedFromWger() {
  const lookup = db.prepare("SELECT id, deleted_at FROM exercises WHERE source='wger' AND external_id=? AND is_global=1");
  const revive = db.prepare("UPDATE exercises SET deleted_at=NULL, updated_at=datetime('now') WHERE id=?");
  const insert = db.prepare(
    `INSERT INTO exercises
      (name, category, primary_muscles, secondary_muscles, equipment,
       instructions, img_url, external_id, source, is_global)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'wger', 1)`
  );
  let rows;
  try {
    rows = await fetchWgerRows();
  } catch (e) {
    logger.error(`[wger] ${e.message}`);
    return 0;
  }
  let count = 0;
  db.transaction(() => {
    const statements = new Map();
    for (const row of rows) {
      const existing = lookup.get(row.external_id);
      let id = existing?.id;
      if (!existing) {
        id = insert.run(row.name, row.category, JSON.stringify(row.primary_muscles),
          JSON.stringify(row.secondary_muscles), JSON.stringify(row.equipment), row.instructions,
          row.img_url, row.external_id).lastInsertRowid;
        count++;
      } else if (existing.deleted_at) {
        revive.run(id);
        count++;
      }
      for (const {statement, values} of wgerMetadata(row, id)) {
        if (!statements.has(statement)) statements.set(statement, db.prepare(statement));
        statements.get(statement).run(...values);
      }
    }
  })();
  return count;
}
