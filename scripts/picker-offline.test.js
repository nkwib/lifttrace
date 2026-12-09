/**
 * The web app in a gym with no signal. The add-exercise sheet's details of an
 * exercise never opened online come from the kept full library; the sheet's
 * lean list never answers a screen that reads full rows; the library kept
 * unchanged by its ETag is not the first copy dropped when room runs out.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fakeIndexedDB } from './fixtures/fake-indexeddb.js';

globalThis.BroadcastChannel = undefined;
Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true, writable: true });
const setOnline = (on) => Object.defineProperty(globalThis, 'navigator', { value: { onLine: on }, configurable: true, writable: true });

const full = [{ id: 7, name: 'Squat', instructions: 'Sit back', primary_muscles: ['quads'] }, { id: 8, name: 'Row', instructions: 'Pull' }];
const lean = [{ id: 7, ids: [7], name: 'Squat' }];

async function harness(tag) {
  setOnline(true);
  const { idb, env } = fakeIndexedDB();
  globalThis.indexedDB = idb;
  const mod = await import('../src/lib/offline-api.js?' + tag);
  const state = { down: false, etag: 'W/"a"' };
  const server = async (url) => {
    if (state.down) throw new TypeError('Failed to fetch');
    const body = String(url).includes('view=picker') ? lean : String(url).match(/\/api\/exercises\/\d+/) ? full[0] : full;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ETag: state.etag } });
  };
  const get = async (url) => { const res = await mod.offlineFetch(url, {}, server); return { status: res.status, body: await res.json() }; };
  const offline = () => { state.down = true; setOnline(false); };
  const answers = () => env.dbs.get('lifttrace-offline-single').stores.get('answers').rows;
  return { mod, get, offline, answers, server, state };
}

test('offline, details of an exercise never opened come from the kept full library', async () => {
  const h = await harness('details');
  await h.get('/api/exercises?view=picker&locale=en');
  await h.get('/api/exercises');
  h.offline();
  const detail = await h.get('/api/exercises/7');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.instructions, 'Sit back');
  assert.equal((await h.get('/api/exercises/9')).status === 200, false);
});

test('the library is kept as it came, unparsed, and still answers offline', async () => {
  const h = await harness('blob');
  await h.get('/api/exercises?view=picker&locale=en');
  await h.get('/api/exercises');
  // Parsing it and storing it as objects blocked the page while the sheet was open.
  assert.ok(h.answers().get('/api/exercises').body instanceof Blob);
  assert.ok(h.answers().get('/api/exercises?view=picker&locale=en').body instanceof Blob);
  h.offline();
  assert.deepEqual((await h.get('/api/exercises')).body, full);
  assert.deepEqual((await h.get('/api/exercises?view=picker&locale=en')).body, lean);
  assert.equal((await h.get('/api/exercises/8')).body.instructions, 'Pull');
});

test('the library a worker downloaded is kept once per ETag and answers offline', async () => {
  const h = await harness('worker');
  const blob = () => new Blob([JSON.stringify(full)], { type: 'application/json' });
  await h.mod.keepAnswerBody('/api/exercises', blob(), 'W/"a"');
  const first = h.answers().get('/api/exercises');
  assert.ok(first.body instanceof Blob);
  await h.mod.keepAnswerBody('/api/exercises', blob(), 'W/"a"');
  assert.equal(h.answers().get('/api/exercises').at, first.at, 'the same library is not written again');
  h.offline();
  assert.equal((await h.get('/api/exercises/8')).body.instructions, 'Pull');
});

test('offline, the lean picker list never answers a full-list read, and the reverse', async () => {
  const h = await harness('views');
  await h.get('/api/exercises?view=picker&locale=en');
  h.offline();
  assert.notEqual((await h.get('/api/exercises')).status, 200);
  assert.notEqual((await h.get('/api/exercises?locale=en')).status, 200);
  assert.deepEqual((await h.get('/api/exercises?view=picker&locale=it')).body, lean);
  const g = await harness('views-full');
  await g.get('/api/exercises?locale=en');
  g.offline();
  assert.notEqual((await g.get('/api/exercises?view=picker&locale=en')).status, 200);
  assert.deepEqual((await g.get('/api/exercises')).body, full);
});

test('an answer kept unchanged by its ETag counts as recently used when room runs out', async () => {
  const h = await harness('trim');
  const url = '/api/exercises?view=picker&locale=en';
  await h.get(url);
  h.answers().get(url).at = 1;
  await h.get(url); // unchanged: not written again, but seen now
  for (let i = 0; i < 400; i++) h.answers().set(`/api/programs/${i}`, { key: `/api/programs/${i}`, body: {}, at: 1000 + i });
  for (let i = 0; i < 25; i++) await h.get(`/api/templates/${i}`);
  assert.ok(h.answers().has(url));
  assert.equal(h.answers().has('/api/programs/0'), false);
});

test('the sheet keeps the full library for offline details, once a session and only on the web', () => {
  const api = readFileSync(new URL('../src/lib/api.js', import.meta.url), 'utf8');
  assert.match(api, /keepLibraryOffline: \(\) => \{\n\s+if \(_libraryKept\) return;/);
  assert.doesNotMatch(api, /platform\.js/);
  const picker = readFileSync(new URL('../src/components/exercises/ExercisePicker.svelte', import.meta.url), 'utf8');
  assert.match(picker, /if \(!isNative\) keep = setTimeout\(\(\) => LtApi\.keepLibraryOffline\(\)/);
  // Downloaded in a worker: received on the page it blocked the open sheet.
  assert.match(api, /import\('\.\/library-keeper\.js'\)\.then\(m => m\.keepLibrary\(\)\)/);
  const keeper = readFileSync(new URL('../src/lib/library-keeper.js', import.meta.url), 'utf8');
  assert.match(keeper, /new Worker\(new URL\('\.\/library-keeper\.worker\.js', import\.meta\.url\)/);
  assert.match(keeper, /keepAnswerBody\(path, got\.blob, got\.etag\)/);
});
