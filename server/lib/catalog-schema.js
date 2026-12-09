import { catalogSchema } from '../../src/lib/catalog/schema.js';

// The views are dropped and recreated on every open. In one transaction, a
// live server reading them from another connection (the cron media check, a
// maintenance script) sees the old views or the new ones, never none, and a
// start that dies half way leaves them as they were.
export function applyCatalogSchema(db) {
  db.transaction(() => db.exec(catalogSchema))();
}
