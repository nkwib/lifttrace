// v2 packs stamp their names llm-senior. An accepted one is displayed like
// any accepted model name, and a later decision replaces it.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { applyEnrichmentPack } = await import('../server/lib/enrichment-pack.js');
const { catalogRows } = await import('../server/lib/exercise-names.js');

const pack = (hash, text) => ({ source: 'free-db', external_id: 'B', input_hash: hash, taxonomy_version: 'v0', fields: {},
  names: { it: [{ text, kind: 'name', source: 'llm-senior', confidence: 1 }] }, license: { name: 'x' } });
const decisions = (decision, text) => ({ schema: 'lifttrace-enrichment-review/1', pack_id: 'p2', taxonomy_version: 'v0',
  decisions: [{ source: 'free-db', external_id: 'B', field: 'names.it', decision, proposed: text }], duplicates: [] });
const shown = () => catalogRows(db.prepare('SELECT * FROM exercises').all(), null, 'it')[0];

test('accepted llm-senior names are displayed and withdrawn on reject', () => {
  db.exec(`INSERT INTO exercises(id,name,source,external_id,is_global,equipment) VALUES(1,'Bench','free-db','B',1,'[]')`);
  applyEnrichmentPack([pack('h1', 'Panca')], { packId: 'p2', decisions: decisions('accept', 'Panca') });
  assert.equal(shown().display_name, 'Panca');
  applyEnrichmentPack([pack('h2', 'Panca piana')], { packId: 'p2', decisions: decisions('accept', 'Panca piana') });
  assert.deepEqual(shown().names.map(n => n.text), ['Panca piana']);
  applyEnrichmentPack([pack('h3', 'Panca piana')], { packId: 'p2', decisions: decisions('reject', 'Panca piana') });
  assert.deepEqual([shown().display_name, shown().names], ['Bench', []]);
});
