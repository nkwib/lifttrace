import db from '../db.js';

const hosts = new Set(['wger.de','static.exercisedb.dev','raw.githubusercontent.com']);
export async function probeMedia(input, fetchFn = fetch) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.port || url.username || url.password) return null;
  const res = await fetchFn(url,{method:'GET',headers:{Range:'bytes=0-0'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  // A host can ignore Range. Drop the body even on 200.
  await res.body?.cancel();
  if (res.status === 429) return 'throttled';
  if (res.status === 404 || res.status === 410) return 'dead';
  return res.ok ? 'ok' : null;
}

export const recordMediaCheck = db.transaction((url,status,checkedAt) => {
  const assets = db.prepare('SELECT * FROM catalog_media_assets WHERE url=?').all(url);
  // updated_at is the sync cursor: only a changed status is news to phones.
  const write = db.prepare(`INSERT INTO exercise_media
    (id,exercise_id,kind,url,source,source_url,author,license,license_url,is_main,status,checked_at)
    VALUES(@id,@exercise_id,@kind,@url,@source,@source_url,@author,@license,@license_url,@is_main,@status,@checked_at)
    ON CONFLICT(id) DO UPDATE SET url=excluded.url,status=excluded.status,checked_at=excluded.checked_at,
      updated_at=CASE WHEN status IS excluded.status AND url IS excluded.url THEN updated_at ELSE datetime('now') END`);
  for (const asset of assets) write.run({...asset,status:status ?? asset.status,checked_at:checkedAt});
});
