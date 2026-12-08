import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { default: routes } = await import('../server/routes/exercises.js');
const { libraryNameIndex } = await import('../server/lib/exercise-names.js');
const { searchExercisesCore } = await import('../server/lib/mcp/tools/search-exercises.js');
const express = createRequire(new URL('../server/package.json', import.meta.url))('express');

test('aliases work through HTTP, MCP and name resolution with locale and owner isolation', async () => {
  const app = express();
  app.use(express.json(), routes);
  const srv = app.listen(0,'127.0.0.1');
  await new Promise(resolve => srv.once('listening',resolve));
  const call = (path, method='GET', body) => fetch('http://127.0.0.1:'+srv.address().port+path,
    {method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try {
    db.prepare("INSERT INTO exercises(id,name,is_global) VALUES(3,'Press',1)").run();
    const response = await call('/3/aliases','POST',{text:'Pànca',locale:'it'});
    assert.equal(response.status,201);
    const alias = await response.json();
    const [row] = await (await call('/?search=panca&locale=it-IT')).json();
    assert.equal(row.name,'Press');
    assert.equal(row.canonical_uuid,null);
    assert.deepEqual(row.names.map(n=>n.text),['Pànca']);
    assert.deepEqual((await (await call('/?search=panca&locale=en')).json())[0].names,[]);
    assert.equal(libraryNameIndex(null).get('panca'),3);
    assert.equal(searchExercisesCore(null,{query:'panca'}).exercises[0].exercise_id,3);
    assert.equal(searchExercisesCore(2,{query:'panca'}).count,0);
    assert.equal(libraryNameIndex(2).has('panca'),false);
    assert.ok((await call('/3/aliases/'+alias.id,'DELETE')).ok);
    assert.deepEqual(await (await call('/?search=panca')).json(),[]);
  } finally { await new Promise(resolve=>srv.close(resolve)); }
});
