/**
 * A name remembered for an exercise goes up as an alias. A server from before
 * aliases answers that route 404: the name is still kept on the device (the
 * exerciseAliases setting), so the queued alias goes quietly, never as a
 * change the server refused.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fakeIndexedDB } from './fixtures/fake-indexeddb.js';

globalThis.BroadcastChannel = undefined;
Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true, writable: true });
const setOnline = (on) => Object.defineProperty(globalThis, 'navigator', { value: { onLine: on }, configurable: true, writable: true });

test('web: an alias the server has no route for is dropped quietly', async () => {
  setOnline(false);
  const { idb } = fakeIndexedDB();
  globalThis.indexedDB = idb;
  const mod = await import('../src/lib/offline-api.js?alias-404');
  let up = false;
  const server = async (url, init) => {
    if (!up) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ error: 'Not found' }), { status: init?.method === 'POST' ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
  };
  const res = await mod.offlineFetch('/api/exercises/5/aliases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Panca', locale: 'it' }) }, server);
  assert.ok(res.ok);
  assert.equal(await mod.pendingCount(), 1);
  up = true; setOnline(true);
  await mod.flushOutbox();
  assert.equal(await mod.pendingCount(), 0);
  assert.deepEqual(await mod.refusedChanges(), []);
});

test('phone: the sync queue drops an alias create answered 404 as done', () => {
  const sync = readFileSync(new URL('../src/lib/sync.js', import.meta.url), 'utf8');
  assert.match(sync, /e\.status === 404 && \(payload\.method === 'DELETE' \|\| aliasRoute\(payload\.path\)\)/);
});
