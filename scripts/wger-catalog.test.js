import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { seedFromWger } = await import('../server/exercise-sources/wger.js');

test('re-import repairs legacy equipment, retains translated aliases and credits, skips generated media', async () => {
  const item = { id: 8, license_author: 'Original', license: {short_name: 'CC0', url: 'https://example.org/cc0'},
    translations: [{ language: 2, name: 'Press', license: 1, license_author: 'Writer' },
      { language: 13, name: 'Spinta', aliases: [{ alias: 'Pànca' }], license: 2, license_author: 'Translator' }],
    equipment: [8, 9, 12, 11].map(id => ({id})), images: [
      { image: 'generated', is_main: true, is_ai_generated: true }, { image: 'still', license: 3, license_author: 'Artist' },
      { image: 'extra', license: 1 }], videos: [{video: 'clip.mp4', license: 2, license_author: 'Director'}] };
  const id = db.prepare("INSERT INTO exercises(name,external_id,source,is_global,img_url) VALUES ('Press',8,'wger',1,'generated')").run().lastInsertRowid;
  const original = global.fetch;
  global.fetch = async url => ({ok:true, json:async () => ({results:url.includes('/language/') ? [{id:2,short_name:'en'},{id:13,short_name:'it'}] : [item]})});
  try {
    for (let i=0;i<2;i++) await seedFromWger();
    const row = db.prepare('SELECT * FROM exercises WHERE id=?').get(id);
    assert.deepEqual(JSON.parse(row.equipment), ['Bench','Incline bench','Cable machine','Resistance band']);
    assert.equal(row.img_url,'still');
    assert.equal(row.license_author,'Original');
    assert.deepEqual(db.prepare('SELECT locale,fold,kind,author FROM exercise_names ORDER BY locale,kind').all().map(Object.values),
      [['en','press','name','Writer'],['it','panca','alias','Translator'],['it','spinta','name','Translator']]);
    assert.deepEqual(db.prepare('SELECT url,license,author FROM exercise_media ORDER BY url').all().map(Object.values),
      [['clip.mp4','CC-BY-SA 4','Director'],['extra','CC-BY-SA 3',null],['still','CC0','Artist']]);
  } finally { global.fetch = original; }
});

test('every wger licence id is credited, an unknown one is not shown, an unknown language is skipped', async () => {
  const image = { id: 50, image: 'a.png', license: 4, license_author: 'Ann' };
  const item = () => ({ id: 9, license: 5, translations: [{ language: 2, name: 'Row', license: 5 }, { language: 77, name: 'Rij', license: 1 }],
    images: [image, { id: 51, image: 'b.png', license: 99, license_author: 'Bob' }], videos: [] });
  const original = global.fetch;
  global.fetch = async url => ({ok:true, json:async () => ({results:url.includes('/language/') ? [{id:2,short_name:'en'}] : [item()]})});
  try {
    await seedFromWger();
    const row = db.prepare("SELECT * FROM exercises WHERE source='wger' AND external_id=9").get();
    assert.deepEqual([row.license, row.license_url], ['ODbL', 'https://opendatacommons.org/licenses/odbl/']);
    const media = () => db.prepare('SELECT url,license,license_url,status FROM exercise_media WHERE exercise_id=? AND deleted_at IS NULL').all(row.id);
    assert.deepEqual(media().map(m => [m.url, m.license, m.license_url]), [['a.png', 'CC-BY 4', 'https://creativecommons.org/licenses/by/4.0/']]);
    assert.deepEqual(db.prepare('SELECT locale,text FROM exercise_names WHERE exercise_id=?').all(row.id).map(Object.values), [['en', 'Row']]);
    // A new file under the same image id is checked again, not left dead.
    db.prepare("UPDATE exercise_media SET status='dead' WHERE exercise_id=?").run(row.id);
    image.image = 'a2.png';
    await seedFromWger();
    assert.deepEqual(media().map(m => [m.url, m.status]), [['a2.png', null]]);
  } finally { global.fetch = original; }
});
