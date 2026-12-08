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
