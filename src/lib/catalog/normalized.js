export const normalizationQuery = `SELECT l.exercise_id, c.* FROM active_exercise_links l
  JOIN canonical_exercises c ON c.uuid=l.canonical_uuid WHERE l.exercise_id IN (SELECT value FROM json_each(?))`;

// Enrichment stores taxonomy ids (data/taxonomy). The app shows, filters
// and counts its own strings: a muscle's app_slug (the id spaced when the app
// has none), an equipment's English label. canonical-labels.test.js keeps
// these equal to the taxonomy files.
export const MUSCLE_LABELS = {chest:'chest',lats:'lats',upper_back:'upper back',lower_back:'lower back',traps:'traps',
  shoulders:'shoulders',front_delts:'front delts',side_delts:'side delts',rear_delts:'rear delts',biceps:'biceps',
  triceps:'triceps',forearms:'forearms',abs:'abs',obliques:'obliques',glutes:'glutes',quads:'quads',hamstrings:'hamstrings',
  calves:'calves',neck:'neck',adductors:'adductors',abductors:'abductors',hip_flexors:'hip flexors',cardio:'cardio'};
export const EQUIPMENT_LABELS = {barbell:'Barbell',ez_bar:'EZ bar',trap_bar:'Trap bar',dumbbell:'Dumbbell',
  kettlebell:'Kettlebell',cable:'Cable',machine:'Machine',bench:'Bench',pullup_bar:'Pull-up bar',dip_bars:'Dip bars',
  band:'Band',bodyweight:'Bodyweight',cardio_machine:'Cardio machine',other:'Other'};
const labelled = (ids,labels) => ids && ids.map(id => labels[id] ?? id);

// The workout editor supports three load types and four set types. Keep the
// richer taxonomy visible without passing unsupported modes to old clients.
export function normalizedRow(row, canonical) {
  const muscles = JSON.parse(canonical?.muscles_norm || '{}');
  const equipment = JSON.parse(canonical?.equipment_norm ?? 'null');
  const laterality = canonical?.load_type ?? null;
  const measurement = canonical?.set_type ?? null;
  const primary = muscles.primary_muscles ?? null, secondary = muscles.secondary_muscles ?? null;
  return {...row, canonical_uuid:canonical?.uuid ?? null,
    movement:canonical?.movement ?? null, apparatus:JSON.parse(canonical?.apparatus || 'null'),
    laterality, measurement, equipment:labelled(equipment,EQUIPMENT_LABELS) ?? row.equipment, equipment_ids:equipment,
    primary_muscles:labelled(primary,MUSCLE_LABELS) ?? row.primary_muscles, primary_muscle_ids:primary,
    secondary_muscles:labelled(secondary,MUSCLE_LABELS) ?? row.secondary_muscles, secondary_muscle_ids:secondary,
    load_type:row.load_type || (['bilateral','unilateral'].includes(laterality) ? laterality : null),
    set_type:row.set_type || (['reps','time','distance'].includes(measurement) ? measurement : null)};
}

// What the statistics read per exercise, cleared rows included (#49): the
// muscles and load type the card shows, so the counts match the library.
export const libraryQuery = `SELECT e.id,e.primary_muscles,e.secondary_muscles,e.category,e.load_type,
  c.uuid,c.muscles_norm,c.load_type AS laterality FROM exercises e
  LEFT JOIN active_exercise_links l ON l.exercise_id=e.id LEFT JOIN canonical_exercises c ON c.uuid=l.canonical_uuid`;
const list = v => { try { const a = typeof v === 'string' ? JSON.parse(v || '[]') : v; return Array.isArray(a) ? a : []; } catch { return []; } };
export function libraryEntry(r) {
  const row = normalizedRow({primary_muscles:list(r.primary_muscles),secondary_muscles:list(r.secondary_muscles),load_type:r.load_type},
    r.uuid ? {uuid:r.uuid,muscles_norm:r.muscles_norm,load_type:r.laterality} : null);
  return {primary:row.primary_muscles,secondary:row.secondary_muscles,category:r.category || '',load_type:row.load_type || null};
}
