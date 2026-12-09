// Free-db's gif_url is the end JPEG of a pair. It must come from the
// same source row as the start. Only ExerciseDB OSS supplies an animation.
// A wger row imported before exercise_media keeps its own picture and video,
// with the row's credit, until a re-import writes its media rows. Liveness
// checks store these under the catalog/ ids, never as imported media.
const imported = alias => `${alias}.id NOT LIKE 'catalog/%'`;
const credit = {
  'free-db': ["'https://github.com/yuhonas/free-exercise-db'", 'NULL', "'Unlicense'", "'https://unlicense.org/'"],
  'exercisedb-oss': ["'https://oss.exercisedb.dev/'", 'NULL', "'unknown'", 'NULL'],
  wger: ["'https://wger.de/en/exercise/' || e.external_id || '/view/'", 'e.license_author', 'e.license', 'e.license_url'],
};
const legacyTypes = [
  ['free-db','start','img_url'], ['free-db','end','gif_url'], ['exercisedb-oss','animation','gif_url'],
  ['wger','still','img_url'], ['wger','video','video_url'],
];
const legacy = legacyTypes.map(([source,kind,column]) => {
  const id = `'catalog/' || e.id || '/${kind}'`;
  const [sourceUrl,author,license,licenseUrl] = credit[source];
  return `SELECT ${id} AS id,e.id AS exercise_id,'${kind}' AS kind,e.${column} AS url,e.source,
    ${sourceUrl} AS source_url,${author} AS author,${license} AS license,${licenseUrl} AS license_url,
    0 AS is_main,m.status,m.checked_at
    FROM exercises e LEFT JOIN exercise_media m ON m.id=${id} AND m.url=e.${column}
    WHERE e.is_global=1 AND e.source='${source}' AND e.deleted_at IS NULL AND length(e.${column})>0
    ${source === 'wger' ? `AND NOT EXISTS (SELECT 1 FROM exercise_media x WHERE x.exercise_id=e.id AND x.deleted_at IS NULL AND ${imported('x')})` : ''}`;
});

// Views hold no data. Rebuilt on every open so a changed definition reaches
// databases that created an older one.
export const mediaSchema = `DROP VIEW IF EXISTS catalog_media_assets;
  CREATE VIEW catalog_media_assets AS
  SELECT m.id,m.exercise_id,m.kind,m.url,m.source,m.source_url,m.author,m.license,m.license_url,m.is_main,m.status,m.checked_at
  FROM exercise_media m JOIN exercises e ON e.id=m.exercise_id
  WHERE m.source='wger' AND e.source='wger' AND e.is_global=1 AND m.deleted_at IS NULL AND e.deleted_at IS NULL AND ${imported('m')}
  UNION ALL ${legacy.join('\n UNION ALL ')};`;

export const mediaQuery = `WITH requested AS (SELECT value AS id FROM json_each(?)),
  donors AS (
    SELECT id AS target_id,id AS exercise_id FROM requested
    UNION
    SELECT r.id,other.exercise_id FROM requested r JOIN active_exercise_links own ON own.exercise_id=r.id
    JOIN active_exercise_links other ON other.canonical_uuid=own.canonical_uuid
  )
  SELECT d.target_id,m.* FROM donors d JOIN catalog_media_assets m ON m.exercise_id=d.exercise_id
  WHERE m.status IS NOT 'dead' AND NOT EXISTS (SELECT 1 FROM user_settings s
    WHERE s.user_id IS ? AND s.key='catalog_disabled_' || m.source AND s.value='true')
  ORDER BY m.is_main DESC,m.exercise_id,m.id`;

export function groupMedia(rows) {
  const groups = new Map();
  for (const {target_id,...asset} of rows) {
    if (!groups.has(target_id)) groups.set(target_id,[]);
    groups.get(target_id).push(asset);
  }
  return groups;
}

export function selectMedia(assets = []) {
  const first = kind => assets.find(m => m.kind === kind) || null;
  const ends = new Map(assets.filter(m => m.kind === 'end').map(m => [m.exercise_id,m]));
  const starts = assets.filter(m => m.kind === 'start');
  const start = starts.find(m => ends.has(m.exercise_id)) || starts[0] || null;
  const media = {still:start || first('still'),start,end:ends.get(start?.exercise_id) || null,
    animation:first('animation'),video:first('video')};
  const credits = [...new Map(Object.values(media).filter(Boolean).map(m => [m.url,m])).values()];
  return {media,credits};
}

// Use the canonical read model for catalogs; custom uploads and older servers
// still supply the original three URL fields.
export function displayMedia(exercise) {
  if (exercise?.media && ['wger','free-db','exercisedb-oss'].includes(exercise.source)) {
    const {still,end,animation,video} = exercise.media;
    return {img_url:still?.url, gif_url:end?.url || animation?.url, video_url:video?.url};
  }
  return exercise || {};
}

const FRAME = /\.(jpe?g|png|webp)(?:[?#]|$)/i;
const working = (failed, url) => url && !failed?.has(url) ? url : null;
// The picker tile: a start and end frame play as a pair, a row shows the
// still, a large tile animates. `shown` is what a credit may name.
export function pickerFrames(urls, failed, {large = false, reduced = false} = {}) {
  const still = working(failed, urls.img_url), other = working(failed, urls.gif_url);
  const pair = !!still && !!other && other !== still && FRAME.test(other);
  const first = (reduced || pair || !large ? still : other) || still || other;
  return {still, other, pair, first, shown: !first ? [] : pair && !reduced ? [first, other] : [first]};
}
// The details card outside the picker: a video with its poster, a still
// pair, else the GIF, else the still.
export function detailMedia(urls, failed) {
  if (urls.video_url) return [urls.video_url, urls.img_url || urls.gif_url].filter(Boolean);
  const still = working(failed, urls.img_url), other = working(failed, urls.gif_url);
  if (still && other && other !== still && /\.(jpg|jpeg|png|webp)$/i.test(other)) return [still, other];
  return [other || still].filter(Boolean);
}
