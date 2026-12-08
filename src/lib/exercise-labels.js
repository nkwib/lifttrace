/**
 * exercise-labels.js: an exercise's category and equipment in the user's
 * language, for the picker's rows and chips and the Note tab. The stored
 * values stay English ("legs", "Barbell", "Body Only"); `_` is svelte-i18n's
 * $_, and the keys stay literal so the i18n check can find them.
 */
import { normalizeEquipment } from './equipment.js';

/** An equipment word: a picker bucket ("Barbell") or a note's hint ("ez_bar"). Unknown ones stay as written. */
export function equipmentLabel(_, key) {
  switch (String(key || '').toLowerCase()) {
    case 'barbell': return _('equipment_labels.barbell');
    case 'bodyweight': return _('equipment_labels.bodyweight');
    case 'dumbbell': return _('equipment_labels.dumbbell');
    case 'cable': return _('equipment_labels.cable');
    case 'machine': return _('equipment_labels.machine');
    case 'other': return _('equipment_labels.other');
    case 'kettlebell': return _('equipment_labels.kettlebell');
    case 'ez_bar': return _('equipment_labels.ez_bar');
    case 'smith': return _('equipment_labels.smith');
    case 'band': return _('equipment_labels.band');
    case 'short_bar': return _('equipment_labels.short_bar');
    default: return key || '';
  }
}

/** A library category id ("legs"); an unknown one stays as written. */
export function categoryLabel(_, id) {
  switch (id) {
    case 'chest': return _('statistics.categories.chest');
    case 'back': return _('statistics.categories.back');
    case 'shoulders': return _('statistics.categories.shoulders');
    case 'arms': return _('statistics.categories.arms');
    case 'legs': return _('statistics.categories.legs');
    case 'core': return _('statistics.categories.core');
    case 'cardio': return _('statistics.categories.cardio');
    case 'other': return _('statistics.categories.other');
    default: return id || '';
  }
}

/** "Legs · Machine": a row's subtitle, equipment folded into the picker's buckets, each once. */
export function exerciseSubtitle(_, exercise) {
  const kit = [...new Set((exercise?.equipment || []).map(normalizeEquipment).filter(Boolean))];
  return [exercise?.category ? categoryLabel(_, exercise.category) : '', ...kit.map(k => equipmentLabel(_, k))].filter(Boolean).join(' · ');
}
