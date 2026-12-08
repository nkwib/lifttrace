export const normalizationQuery = `SELECT l.exercise_id, c.* FROM active_exercise_links l
  JOIN canonical_exercises c ON c.uuid=l.canonical_uuid WHERE l.exercise_id IN (SELECT value FROM json_each(?))`;

// The workout editor supports three load types and four set types. Keep the
// richer taxonomy visible without passing unsupported modes to old clients.
export function normalizedRow(row, canonical) {
  const muscles = JSON.parse(canonical?.muscles_norm || '{}');
  const equipment = JSON.parse(canonical?.equipment_norm ?? 'null');
  const laterality = canonical?.load_type ?? null;
  const measurement = canonical?.set_type ?? null;
  return {...row, canonical_uuid:canonical?.uuid ?? null,
    movement:canonical?.movement ?? null, apparatus:JSON.parse(canonical?.apparatus || 'null'),
    laterality, measurement, equipment:equipment ?? row.equipment,
    primary_muscles:muscles.primary_muscles ?? row.primary_muscles,
    secondary_muscles:muscles.secondary_muscles ?? row.secondary_muscles,
    load_type:row.load_type || (['bilateral','unilateral'].includes(laterality) ? laterality : null),
    set_type:row.set_type || (['reps','time','distance'].includes(measurement) ? measurement : null)};
}
