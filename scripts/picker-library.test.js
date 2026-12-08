import test from 'node:test';
import assert from 'node:assert/strict';
import { nameKey, pickerLibrary, searchLibrary } from '../src/lib/picker-library.js';
import { foldText } from '../src/lib/search-text.js';
import { pickerRows } from '../src/lib/catalog/picker.js';

test('a canonical group or a folded source name is one picker row; every source id stays addressable', () => {
  const library = pickerLibrary([
    { id:1, canonical_uuid:'group', name:'Développé',display_name:'Spinta', names:[{text:'Bench press'}] },
    { id:2, canonical_uuid:'group', name:'Lift B', aliases:['panca'], primary_muscles:['chest'] }
  ]);
  assert.equal(library.rows.length,1);
  assert.equal(library.byId.get('2'),library.rows[0]);
  for (const q of ['developpe','press bench','Panca']) assert.deepEqual(searchLibrary(library.rows,q),library.rows);
  assert.equal(library.rows[0].name,'Spinta');
  assert.deepEqual(searchLibrary(library.rows,'chest'),[]);
  // Owner Q6 B: same-name rows from different sources stay one row until reviewed.
  const unreviewed = pickerLibrary([{id:3,name:'Développé',source:'wger'},{id:4,name:'Developpe',source:'free-db'}]);
  assert.equal(unreviewed.rows.length,1);
  assert.equal(unreviewed.byId.get('4').id,3);
});

test('a row bridging a canonical group and a same-name row joins them, and grouping lean rows again changes nothing', () => {
  const full = [
    { id:1, name:'Squat', category:'legs', equipment:[] },
    { id:2, name:'Back squat', canonical_uuid:'u', equipment:['Barbell'] },
    { id:3, name:'squat', canonical_uuid:'u', img_url:'s.jpg', gif_url:'e.jpg' },
    { id:4, name:'Row' },
  ];
  const lean = pickerRows(full);
  assert.deepEqual(lean.map(r => [r.id, r.ids, r.name, r.category, r.equipment, r.img_url]),
    [[1,[1,2,3],'Squat','legs',['Barbell'],'s.jpg'],[4,[4],'Row',null,[],null]]);
  assert.deepEqual(pickerRows(lean),lean);
  assert.deepEqual(Object.keys(lean[0]).sort(),
    ['canonical_uuid','category','equipment','gif_url','id','ids','img_url','load_type','name','names','set_type']);
  const library = pickerLibrary([...lean, { id:9, name:'ROW', is_global:0 }]);
  assert.equal(library.rows.length,2);
  assert.equal(library.byId.get('9'),library.byId.get('4'));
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
