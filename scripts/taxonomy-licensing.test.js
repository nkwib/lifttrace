// No exercisedb-oss text in the repo: its media are hotlinked, its names,
// instructions and facet labels stay on its side. The taxonomy keeps only
// the crosswalks of sources whose licence allows a copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('the taxonomy holds no exercisedb-oss labels', () => {
  const dir = new URL('../data/taxonomy/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(text, /exercisedb/i, file);
    for (const source of Object.keys(JSON.parse(text).crosswalk || {})) assert.ok(['wger', 'free-db'].includes(source), `${file}: ${source}`);
  }
});
