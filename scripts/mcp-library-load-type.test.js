// An exercise unilateral only through an applied pack: the MCP tools count
// the volume the app and the statistics count, not the source row's.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { default: db } = await import('../server/db.js');
const { getExerciseProgressCore } = await import('../server/lib/mcp/tools/get-exercise-progress.js');
const { listRecentWorkoutsCore } = await import('../server/lib/mcp/tools/list-recent-workouts.js');

test('MCP volume follows the canonical load type', () => {
  db.exec(`INSERT INTO users(id,username,password_hash,role) VALUES(1,'owner','x','admin');
    INSERT INTO exercises(id,name,source,external_id,is_global,category) VALUES(1,'Lateral raise','free-db','Raise',1,'shoulders');
    INSERT INTO canonical_exercises(uuid,slug,load_type) VALUES('u','raise','unilateral');
    INSERT INTO exercise_links(canonical_uuid,source,external_id,exercise_id) VALUES('u','free-db','Raise',1);
    INSERT INTO workout_log(user_id,date,exercises) VALUES(1,'2026-01-05','[{"exercise_id":1,"exercise_name":"Lateral raise","sets":[{"reps":10,"weight":10,"completed":true}]}]');`);
  const { progress } = getExerciseProgressCore(1, { exercise_id: 1, start: '2026-01-01', end: '2026-01-31' });
  assert.equal(progress[0].totalVolume, 200);
  const { workouts } = listRecentWorkoutsCore(1, {});
  assert.equal(workouts[0].total_volume, 200);
  // An entry's own load type still wins.
  db.exec(`UPDATE workout_log SET exercises='[{"exercise_id":1,"exercise_name":"Lateral raise","load_type":"bilateral","sets":[{"reps":10,"weight":10,"completed":true}]}]'`);
  assert.equal(listRecentWorkoutsCore(1, {}).workouts[0].total_volume, 100);
});
