import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (f) => JSON.parse(readFileSync(new URL(`../src/i18n/${f}.json`, import.meta.url), 'utf8'));
const paths = (o, pre = '') => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === 'object' && !Array.isArray(v) ? paths(v, `${pre}${k}.`) : [`${pre}${k}`]);

// i18n:check only reports orphaned keys; a block under the wrong parent
// silently falls back to English, so fail on any key en.json lacks.
for (const lang of ['it', 'de', 'es', 'nl', 'ru', 'zh-Hans']) {
  test(`${lang}.json has no key that en.json lacks`, () => {
    const en = new Set(paths(load('en')));
    assert.deepEqual(paths(load(lang)).filter(k => !en.has(k)), []);
  });
}
