import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEquipment } from '../src/lib/equipment.js';
import { EQUIPMENT_LABELS } from '../src/lib/catalog/normalized.js';

test('a pull-up bar and dip bars filter as bodyweight, not as other', () => {
  assert.equal(normalizeEquipment('Pull-up bar'),'Bodyweight');
  assert.equal(normalizeEquipment('Chin-up bar'),'Bodyweight');
  assert.equal(normalizeEquipment('Dip bars'),'Bodyweight');
  assert.equal(normalizeEquipment(EQUIPMENT_LABELS.pullup_bar),'Bodyweight');
  assert.equal(normalizeEquipment(EQUIPMENT_LABELS.dip_bars),'Bodyweight');
  assert.equal(normalizeEquipment('Assisted pull-up machine'),'Machine');
  assert.equal(normalizeEquipment('Kettlebell'),'Other');
});
