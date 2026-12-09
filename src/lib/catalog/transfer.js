// Fixed identifiers for untrusted backup and sync input. Values stay bound.
export const catalogColumns = {
  exercise_reviews: 'id source external_id field pack_id input_hash taxonomy_version decision value provenance updated_at deleted_at',
  canonical_exercises: 'uuid slug movement apparatus equipment_norm muscles_norm load_type set_type enriched_at updated_at deleted_at',
  exercise_links: 'canonical_uuid source external_id exercise_id revision confidence reviewed_by updated_at deleted_at',
  exercise_names: 'id canonical_uuid exercise_id locale text fold kind scope user_id source author license license_url source_url updated_at deleted_at',
  exercise_media: 'id exercise_id kind url source source_url author license license_url is_main status checked_at updated_at deleted_at',
};
export const catalogTables = Object.keys(catalogColumns);
// What phones pull. The review audit (thousands of provenance blobs) is read
// only by the server's applier and dry run; backups still carry it.
export const pulledCatalogTables = catalogTables.filter(t => t !== 'exercise_reviews');

export function catalogReplace(table, row) {
  const columns = catalogColumns[table].split(' ');
  return { statement: `INSERT OR REPLACE INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`,
    values: columns.map(k => row[k] ?? null) };
}
