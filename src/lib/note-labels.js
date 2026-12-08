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
    // "60s", 24", "@ 8", a stray number: what that one number is.
    case 'load': return _('note_tab.reading_load', { values });
    case 'reps': return _('note_tab.reading_reps', { values });
    case 'rpe': return _('note_tab.reading_rpe', { values });
    case 'seconds': return _('note_tab.reading_seconds', { values });
    case 'inches': return _('note_tab.reading_inches', { values });
    case 'ignore': return _('note_tab.reading_ignore');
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
    case 'load': return _('note_tab.d_load');
    case 'rpe': return _('note_tab.d_rpe');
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


/** The DOM id of an open item's question, so the stepper's Resolve can bring it into view. */
export const askId = (key) => 'ask-' + String(key).replace(/[^a-z0-9]/gi, '_');
