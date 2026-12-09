import { foldText } from '../search-text.js';

function metadataUpsert(table, id, fields) {
  const keys = Object.keys(fields);
  // A new file under the same media id has not been checked yet.
  const recheck = table === 'exercise_media'
    ? `status=CASE WHEN url IS NOT excluded.url THEN NULL ELSE status END,
        checked_at=CASE WHEN url IS NOT excluded.url THEN NULL ELSE checked_at END,` : '';
  return {
    statement: `INSERT INTO ${table}(id,${keys.join(',')}) VALUES(?,${keys.map(() => '?')})
      ON CONFLICT(id) DO UPDATE SET ${recheck} ${keys.map(k => `${k}=excluded.${k}`)},
        deleted_at=NULL, updated_at=datetime('now')
      WHERE deleted_at IS NOT NULL OR ${keys.map(k => `${k} IS NOT excluded.${k}`).join(' OR ')}`,
    values: [id, ...Object.values(fields)],
  };
}

// A source import owns these two sets. Tombstone withdrawn entries so devices
// also drop old credits and images subsequently flagged as generated.
export function wgerMetadata(row, exerciseId) {
  const source_url = `https://wger.de/en/exercise/${row.external_id}/view/`;
  const statements = [];
  for (const [table, entries] of [['exercise_names', row.names], ['exercise_media', row.media]]) {
    const ids = [];
    for (const entry of entries) {
      const isName = table === 'exercise_names';
      const id = JSON.stringify(['wger', String(row.external_id), entry.kind, entry.key]);
      ids.push(id);
      const {key, ...fields} = entry;
      statements.push(metadataUpsert(table, id, { exercise_id: exerciseId, source_url,
        source: isName ? 'catalog' : 'wger', ...fields,
        ...(isName ? {scope:'global', fold:foldText(entry.text)} : {}) }));
    }
    statements.push({statement: `UPDATE ${table} SET deleted_at=datetime('now'), updated_at=datetime('now')
      WHERE exercise_id=? AND source=? AND deleted_at IS NULL
      ${ids.length ? `AND id NOT IN (${ids.map(() => '?')})` : ''}`,
      values:[exerciseId, table === 'exercise_names' ? 'catalog' : 'wger', ...ids]});
  }
  const fields = { equipment:JSON.stringify(row.equipment), img_url:row.img_url, video_url:row.video_url,
    license:row.license, license_url:row.license_url, license_author:row.author };
  const keys = Object.keys(fields);
  statements.push({statement:`UPDATE exercises SET ${keys.map(k => k+'=?')}, updated_at=datetime('now')
    WHERE id=? AND (${keys.map(k => k+' IS NOT ?').join(' OR ')})`,
    values:[...Object.values(fields), exerciseId, ...Object.values(fields)]});
  return statements;
}
