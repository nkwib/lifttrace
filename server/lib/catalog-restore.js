import db from '../db.js';
import { catalogReplace, catalogTables } from '../../src/lib/catalog/transfer.js';

// Runs inside the restore transaction, after the exercises are back. An
// archive from before the catalog tables keeps the global exercises, so it
// keeps their names, media, links and reviews too. Only the private aliases
// go: the accounts were replaced and a user id may now be someone else.
export function restoreCatalog(data) {
  for (const table of catalogTables) {
    const kept = Array.isArray(data[table]);
    // Devices that already pulled the old rows need their tombstones.
    if (kept) db.prepare(`UPDATE ${table} SET updated_at=datetime('now'),deleted_at=datetime('now') WHERE deleted_at IS NULL`).run();
    if (table === 'exercise_names') {
      if (!kept) db.prepare("UPDATE exercise_names SET updated_at=datetime('now'),deleted_at=datetime('now') WHERE scope='user' AND deleted_at IS NULL").run();
      db.prepare("DELETE FROM exercise_names WHERE scope='user' AND user_id IS NOT NULL AND user_id NOT IN (SELECT id FROM users)").run();
      db.prepare("UPDATE exercise_names SET text='',fold='' WHERE scope='user' AND deleted_at IS NOT NULL").run();
    }
    if (!kept) continue;
    const now = db.prepare("SELECT datetime('now') AS t").get().t;
    for (const row of data[table]) {
      const {statement,values} = catalogReplace(table,{...row,updated_at:now});
      db.prepare(statement).run(...values);
    }
  }
}
