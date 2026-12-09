/**
 * The add-exercise sheet asks for the exercise library on every open. An
 * unchanged answer (same ETag) that is still kept is not written to the
 * offline copy again; a changed one is, and offline the copy answers.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeIndexedDB } from './fixtures/fake-indexeddb.js';

globalThis.BroadcastChannel = undefined;
Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true, writable: true });
const setOnline = (on) => Object.defineProperty(globalThis, 'navigator', { value: { onLine: on }, configurable: true, writable: true });

test('an unchanged picker list is not kept again, a changed one is, and offline the kept copy answers', async () => {
  setOnline(true);
  const { idb, env } = fakeIndexedDB();
  globalThis.indexedDB = idb;
  const mod = await import('../src/lib/offline-api.js?picker-mirror');
  let body = [{ id: 1, ids: [1], name: 'Squat' }], tag = 'W/"a"', down = false;
  const server = async () => {
    if (down) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ETag: tag } });
  };
  const url = '/api/exercises?view=picker&locale=en';
  const answers = () => env.dbs.get('lifttrace-offline-single').stores.get('answers').rows;
  const keptAt = () => answers().get(url)?.at;
  // Kept as it came (a Blob), parsed only when read back offline.
  const kept = async () => JSON.parse(await answers().get(url).body.text());
  assert.deepEqual(await (await mod.offlineFetch(url, {}, server)).json(), body);
  const first = keptAt();
  assert.ok(first);
  answers().get(url).at = 1;
  assert.deepEqual(await (await mod.offlineFetch(url, {}, server)).json(), body);
  assert.equal(keptAt(), 1, 'same ETag: no second write');
  body = [{ id: 1, ids: [1, 2], name: 'Squat' }]; tag = 'W/"b"';
  await (await mod.offlineFetch(url, {}, server)).json();
  assert.notEqual(keptAt(), 1);
  assert.deepEqual(await kept(), body);
  answers().delete(url);
  body = [...body]; // same tag, copy gone: kept again
  await (await mod.offlineFetch(url, {}, server)).json();
  assert.deepEqual(await kept(), body);
  down = true; setOnline(false);
  assert.deepEqual(await (await mod.offlineFetch(url, {}, server)).json(), body);
});
