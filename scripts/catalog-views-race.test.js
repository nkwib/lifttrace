import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const Database = createRequire(new URL('../server/package.json', import.meta.url))('better-sqlite3');

// The worker stands for a second process starting on the same file: it runs
// the catalog schema the server runs at every open, again and again.
const opener = `
  const { workerData, parentPort } = require('node:worker_threads');
  const Database = require(workerData.sqlite);
  import(workerData.schema).then(({ applyCatalogSchema }) => {
    const db = new Database(workerData.file);
    db.pragma('journal_mode = WAL');
    let runs = 0;
    for (const until = Date.now() + workerData.ms; Date.now() < until;) { applyCatalogSchema(db); runs++; }
    db.close();
    parentPort.postMessage(runs);
  });`;

test('a second process opening the database never fails the live reads of the catalog views', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lt-views-'));
  const file = join(dir, 'app.db');
  try {
    const { applyCatalogSchema } = await import('../server/lib/catalog-schema.js');
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.exec(`CREATE TABLE exercises (id INTEGER PRIMARY KEY, name TEXT, source TEXT, external_id TEXT, is_global INTEGER,
      img_url TEXT, gif_url TEXT, video_url TEXT, license TEXT, license_url TEXT, license_author TEXT, deleted_at TEXT)`);
    applyCatalogSchema(db);
    const worker = new Worker(opener, { eval: true, workerData: {
      file, ms: 1500, schema: new URL('../server/lib/catalog-schema.js', import.meta.url).href,
      sqlite: createRequire(new URL('../server/package.json', import.meta.url)).resolve('better-sqlite3'),
    } });
    const runs = new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); });
    let reads = 0, failed = 0, done = false;
    runs.finally(() => { done = true; });
    while (!done) {
      for (const view of ['catalog_names', 'active_exercise_links', 'catalog_media_assets']) {
        try { db.prepare(`SELECT count(*) n FROM ${view}`).get(); reads++; } catch { failed++; }
      }
      await new Promise(resolve => setImmediate(resolve));
    }
    db.close();
    assert.ok(await runs > 10, 'the schema ran many times');
    assert.ok(reads > 100, 'the reader read many times');
    assert.equal(failed, 0);
    assert.match(readFileSync(new URL('../server/db.js', import.meta.url), 'utf8'), /\napplyCatalogSchema\(db\);/, 'the server opens through it');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
