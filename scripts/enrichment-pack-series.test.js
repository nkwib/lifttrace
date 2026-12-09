import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { applyPackSeries, applyConfiguredPack } = await import('../server/lib/enrichment-pack.js');
const fixture = new URL('./fixtures/canonical-pack/', import.meta.url);
const base = JSON.parse(readFileSync(new URL('owner-decisions.json', fixture)));

// A pack directory as the enrichment repo exports it: rows, the review page's
// manifest and the owner's decisions for that pack only.
function packDir(root, name, packId, decisions) {
  const out = mkdtempSync(join(root, name + '.'));
  copyFileSync(new URL('free-db.jsonl', fixture), join(out, 'free-db.jsonl'));
  const items = Object.fromEntries(decisions.map((d, i) => [i, { r: d.source + ':' + d.external_id, f: d.field, p: d.proposed }]));
  writeFileSync(join(out, 'owner-review.html'), `<script>\nconst D = ${JSON.stringify({ meta: { pack_id: packId, schema: base.schema }, items })};\n</script>`);
  writeFileSync(join(out, 'owner-decisions.json'), JSON.stringify({ ...base, pack_id: packId, decisions, duplicates: [] }));
  return out;
}

test('packs apply in order, each against its own decisions, and a mismatched pair applies nothing', () => {
  const root = mkdtempSync(join(tmpdir(), 'pack-series-'));
  try {
    db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global) VALUES (1,'Original','free-db','Bench_A',1)`);
    const [equipment, , names] = base.decisions;
    const v1 = packDir(root, 'v1', 'pack-v1', [equipment]);
    const v2 = packDir(root, 'v2', 'pack-v2', [names]);
    const pair = dir => ({ packs: dir, decisions: join(dir, 'owner-decisions.json'), reviewPage: join(dir, 'owner-review.html') });
    assert.throws(() => applyPackSeries([pair(v1), { ...pair(v2), reviewPage: join(v1, 'owner-review.html') }]), /pack_id/);
    assert.equal(db.prepare('SELECT count(*) n FROM exercise_reviews').get().n, 0, 'the first pair rolled back too');
    // A delta pack holds only what earlier packs left undecided: deciding a
    // key again would make the two rewrite the row on every boot.
    const again = packDir(root, 'again', 'pack-again', [equipment, names]);
    assert.throws(() => applyPackSeries([pair(v1), pair(again)]), /earlier pack/);
    assert.equal(db.prepare('SELECT count(*) n FROM exercise_reviews').get().n, 0);
    applyConfiguredPack([v1, join(root, 'not-reviewed-yet'), v2].join(delimiter));
    assert.deepEqual(db.prepare('SELECT pack_id,field FROM exercise_reviews ORDER BY pack_id').all().map(Object.values),
      [['pack-v1', 'equipment'], ['pack-v2', 'names.it']]);
    assert.equal(db.prepare('SELECT equipment_norm FROM canonical_exercises').get().equipment_norm, '["bench"]');
    assert.deepEqual(db.prepare("SELECT text FROM exercise_names WHERE source!='user'").all().map(r => r.text), ['Spinta']);
    const changes = () => db.prepare('SELECT total_changes() n').get().n;
    const before = changes();
    applyConfiguredPack([v1, v2].join(delimiter));
    assert.equal(changes(), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a pack that fails is logged and skipped: seeding, imports and boot carry on', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pack-broken-'));
  const { SOURCES, importSource, autoSeed } = await import('../server/exercise-sources/index.js');
  const saved = { dir: process.env.EXERCISE_ENRICHMENT_DIR, sources: process.env.EXERCISE_SOURCES };
  let seeded = 0;
  SOURCES.push({ id: 'fake', name: 'Fake', requiresKey: false, seed: async () => ++seeded });
  try {
    const stale = packDir(root, 'stale', 'pack-v1', [base.decisions[0]]);
    writeFileSync(join(stale, 'owner-review.html'), '<script>\nconst D = {"meta":{"pack_id":"other","schema":"x"},"items":{}};\n</script>');
    process.env.EXERCISE_ENRICHMENT_DIR = stale;
    assert.doesNotThrow(() => applyConfiguredPack());
    assert.equal(await importSource('fake'), 1);
    db.exec('DELETE FROM exercises');
    process.env.EXERCISE_SOURCES = 'fake';
    await autoSeed();
    assert.equal(seeded, 2);
  } finally {
    SOURCES.pop();
    for (const [k, v] of [['EXERCISE_ENRICHMENT_DIR', saved.dir], ['EXERCISE_SOURCES', saved.sources]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    rmSync(root, { recursive: true, force: true });
  }
});
