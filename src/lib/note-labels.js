/**
 * note-labels.js: the words for the Note tab's questions, shared by the sheet
 * (NoteAsks, NoteChips, NoteBlock) and the diary's Check chip (ReviewSheet),
 * so a question reads the same in both places. `_` is svelte-i18n's $_;
 * the keys stay literal so the i18n check can find them.
 */

/** "15 kg × 8 reps" for a reading of "15x8"; numbers are the ones written. */
export function readingLabel(_, id, numbers = [], unit = 'kg', fallback = null) {
  const [a, b, c] = numbers;
  const values = { a, b, c, unit: unit === 'lbs' ? 'lb' : 'kg' };
  switch (id) {
    case 'weight_x_reps': return _('note_tab.reading_weight_x_reps', { values });
    case 'reps_x_weight': return _('note_tab.reading_reps_x_weight', { values });
    case 'sets_x_reps': return _('note_tab.reading_sets_x_reps', { values });
    case 'weight_x_reps_x_sets': return _('note_tab.reading_weight_x_reps_x_sets', { values });
    case 'sets_x_reps_x_weight': return _('note_tab.reading_sets_x_reps_x_weight', { values });
    case 'separate': return _('note_tab.reading_separate');
    case 'superset': return _('note_tab.reading_superset');
    default: return fallback || String(id);
  }
}

/** The question an ambiguity asks: "“15x8”: what do you mean?", or the grouping one. */
export function questionLabel(_, kind, text) {
  if (kind === 'grouping') return _('note_tab.q_grouping');
  return _('note_tab.q_reading', { values: { text } });
}

/** A dialect reading ("asap" -> as many reps as possible). */
export function dialectLabel(_, id, fallback = null) {
  switch (id) {
    case 'amrap': return _('note_tab.d_amrap');
    case 'other': return _('note_tab.d_other');
    case 'ez_bar': return _('note_tab.d_ez_bar');
    case 'short_bar': return _('note_tab.d_short_bar');
    case 'per_side': return _('note_tab.d_per_side');
    case 'bilateral': return _('note_tab.d_bilateral');
    case 'last_set_failure': return _('note_tab.d_last_set_failure');
    case 'all_sets': return _('note_tab.d_all_sets');
    default: return fallback || String(id);
  }
}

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
