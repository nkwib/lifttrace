import test from 'node:test';
import assert from 'node:assert/strict';
import { nameKey, pickerLibrary, searchLibrary } from '../src/lib/picker-library.js';
import { foldText } from '../src/lib/search-text.js';

test('folded duplicates share search names and both source ids remain addressable', () => {
  const library = pickerLibrary([
    { id:1, name:'Développé', names:[{text:'Bench press'}] },
    { id:2, name:'Developpe', aliases:['panca'], primary_muscles:['chest'] }
  ]);
  assert.equal(library.rows.length,1);
  assert.equal(library.byId.get('2'),library.rows[0]);
  for (const q of ['developpe','press bench','Panca']) assert.deepEqual(searchLibrary(library.rows,q),library.rows);
  assert.deepEqual(searchLibrary(library.rows,'chest'),[]);
});

test('search puts the best match first: whole name, then prefix, then word start, then anywhere', () => {
  const names = ['Flat bench press', 'Pulldown (lat)', 'Lateral raise', 'Lat machine', 'Lat', 'Isolateral row'];
  const library = pickerLibrary(names.map((name, i) => ({ id: i + 1, name })));
  assert.deepEqual(searchLibrary(library.rows, 'lat').map(r => r.name),
    ['Lat', 'Lateral raise', 'Lat machine', 'Pulldown (lat)', 'Flat bench press', 'Isolateral row']);
  assert.deepEqual(searchLibrary(library.rows, 'mach lat').map(r => r.name), ['Lat machine']);
});

test('name keys skip folding for plain ASCII and still fold everything else', () => {
  for (const text of ['  Lat   Machine ', 'Pull-up (wide)', 'Développé  couché', 'Straße', 'ŁOSOŚ', 'Æble\tøl'])
    assert.equal(nameKey(text), foldText(text).trim().replace(/\s+/g, ' '));
  assert.equal(nameKey(null), '');
});
