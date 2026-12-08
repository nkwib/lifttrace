import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { default: routes } = await import('../server/routes/exercises.js');
const express = createRequire(new URL('../server/package.json', import.meta.url))('express');

test('the picker list is lean, one row per exercise, and an unchanged library revalidates as 304', async () => {
  const app = express();
  app.use(express.json(), routes);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(resolve => srv.once('listening', resolve));
  const call = (path, init = {}) => fetch('http://127.0.0.1:' + srv.address().port + path, init);
  const conditional = (path, tag) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: srv.address().port, path,
    headers: { 'If-None-Match': tag } }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject));
  try {
    db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,category,equipment,instructions,img_url,gif_url) VALUES
      (1,'Bench Press','wger',8,1,'chest','["Bench"]','Lie down',NULL,NULL),
      (2,'Bench press','free-db','Bench_Press',1,'chest','["Barbell"]','Lower the bar','s.jpg','e.jpg'),
      (3,'Squat','exercisedb-oss','oss-1',1,'legs','[]','Sit','','sq.gif'),
      (4,'Back squat','free-db','Back_Squat',1,'legs','["Barbell"]','Sit back','b.jpg','c.jpg');
      INSERT INTO canonical_exercises(uuid,slug) VALUES('u','squat');
      INSERT INTO exercise_links(canonical_uuid,source,external_id,exercise_id) VALUES('u','exercisedb-oss','oss-1',3),('u','free-db','Back_Squat',4);`);
    const first = await call('/?view=picker&locale=en');
    assert.equal(first.status, 200);
    assert.match(first.headers.get('cache-control'), /no-cache/);
    const rows = await first.json();
    assert.deepEqual(rows.map(r => [r.id, r.ids, r.name, r.img_url, r.gif_url]),
      [[4, [4, 3], 'Back squat', 'b.jpg', 'c.jpg'], [1, [1, 2], 'Bench Press', 's.jpg', 'e.jpg']]);
    assert.ok(rows.every(r => !('instructions' in r) && !('media' in r) && !('credits' in r)));
    const full = await (await call('/?locale=en')).json();
    assert.equal(full.length, 4);
    const tag = first.headers.get('etag');
    assert.ok(tag);
    // What the browser's cache sends when it revalidates (fetch() would add Cache-Control: no-cache).
    assert.equal(await conditional('/?view=picker&locale=en', tag), 304);
    await call('/1/aliases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Panca', locale: 'en' }) });
    assert.equal(await conditional('/?view=picker&locale=en', tag), 200);
    assert.ok((await (await call('/?view=picker&locale=en')).json())[1].names.includes('Panca'));
  } finally { await new Promise(resolve => srv.close(resolve)); }
});
