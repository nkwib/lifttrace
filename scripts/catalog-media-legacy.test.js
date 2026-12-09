// A wger row imported before exercise_media existed keeps its picture, with
// the credit the row holds, until a re-import writes its media. The views are
// rebuilt on every boot, so a database that created an older definition
// gets the current one.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { catalogRows } = await import('../server/lib/exercise-names.js');
const { pickerRows } = await import('../src/lib/catalog/picker.js');
const { catalogSchema } = await import('../src/lib/catalog/schema.js');
const { recordMediaCheck } = await import('../server/lib/media-check.js');

const row = id => catalogRows([db.prepare('SELECT * FROM exercises WHERE id=?').get(id)], null, 'en')[0];

test('a wger row without media rows shows its own picture and video', () => {
  db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,img_url,video_url,license,license_url,license_author) VALUES
    (901,'Legacy','wger',9001,1,'https://wger.de/media/legacy.png','https://wger.de/media/legacy.mp4','CC-BY-SA 4','https://creativecommons.org/licenses/by-sa/4.0/','Ann'),
    (902,'Imported','wger',9002,1,'https://wger.de/media/old.png',NULL,NULL,NULL,NULL);
    INSERT INTO exercise_media(id,exercise_id,kind,url,source,license,is_main) VALUES ('m',902,'still','https://wger.de/media/new.png','wger','CC0',1)`);
  const legacy = row(901);
  assert.equal(legacy.media.still.url, 'https://wger.de/media/legacy.png');
  assert.equal(legacy.media.still.license, 'CC-BY-SA 4');
  assert.equal(legacy.media.still.author, 'Ann');
  assert.equal(legacy.media.still.source_url, 'https://wger.de/en/exercise/9001/view/');
  assert.equal(legacy.media.video.url, 'https://wger.de/media/legacy.mp4');
  assert.equal(legacy.credits.length, 2);
  const [picked] = pickerRows([legacy]);
  assert.equal(picked.img_url, 'https://wger.de/media/legacy.png');
  // Imported media win; the row's own URL is not shown twice.
  const imported = row(902);
  assert.equal(imported.media.still.url, 'https://wger.de/media/new.png');
  assert.equal(imported.credits.length, 1);
  // A liveness check of the legacy URL neither duplicates nor hides it.
  recordMediaCheck('https://wger.de/media/legacy.png', 'ok', '2026-01-01');
  assert.equal(row(901).credits.length, 2);
  assert.equal(row(901).media.still.status, 'ok');
  recordMediaCheck('https://wger.de/media/legacy.png', 'dead', '2026-01-02');
  assert.equal(row(901).media.still, null);
  assert.equal(row(901).media.video.url, 'https://wger.de/media/legacy.mp4');
});

test('boot replaces a view an older build created', () => {
  const views = () => Object.fromEntries(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='view'").all().map(v => [v.name, v.sql]));
  const current = views();
  db.exec(`DROP VIEW catalog_media_assets; CREATE VIEW catalog_media_assets AS SELECT * FROM exercise_media;
    DROP VIEW catalog_names; CREATE VIEW catalog_names AS SELECT exercise_id AS target_id,* FROM exercise_names`);
  assert.notDeepEqual(views(), current);
  db.exec(catalogSchema);
  assert.deepEqual(views(), current);
});

test('a liveness check that finds nothing new does not make phones pull the row again', () => {
  db.exec(`INSERT INTO exercise_media(id,exercise_id,kind,url,source,license,status,updated_at) VALUES ('n',902,'video','https://wger.de/media/n.mp4','wger','CC0','ok','2020-01-01 00:00:00')`);
  const row = () => db.prepare("SELECT status,checked_at,updated_at FROM exercise_media WHERE id='n'").get();
  recordMediaCheck('https://wger.de/media/n.mp4', 'ok', '2026-02-01');
  assert.deepEqual(row(), { status: 'ok', checked_at: '2026-02-01', updated_at: '2020-01-01 00:00:00' });
  recordMediaCheck('https://wger.de/media/n.mp4', 'dead', '2026-02-02');
  assert.notEqual(row().updated_at, '2020-01-01 00:00:00');
});
