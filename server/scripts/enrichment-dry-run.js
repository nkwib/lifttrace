// Applies owner-reviewed enrichment packs to a copy of a database and reports
// what they would write. Packs apply in the order given; repeat the three
// options once per pack (v1, then the v2 delta pack, ...).
import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({options:{
  db:{type:'string'}, packs:{type:'string',multiple:true}, decisions:{type:'string',multiple:true},
  'review-page':{type:'string',multiple:true},
}});
const pairs = (values.packs || []).map((packs,i) => ({packs,decisions:values.decisions?.[i],reviewPage:values['review-page']?.[i]}));
if (!values.db || !pairs.length || pairs.some(p => !p.decisions || !p.reviewPage)
  || values.decisions.length !== pairs.length || values['review-page'].length !== pairs.length) {
  throw new Error('Usage: node server/scripts/enrichment-dry-run.js --db DB (--packs DIR --decisions JSON --review-page HTML)...');
}
const scratch = mkdtempSync(join(tmpdir(),'lifttrace-review-'));
let db;
try {
  process.env.DB_PATH = join(scratch,'copy.db');
  const original = new Database(values.db,{readonly:true,fileMustExist:true});
  try { await original.backup(process.env.DB_PATH); } finally { original.close(); }
  ({default:db} = await import('../db.js'));
  const {applyPackSeries} = await import('../lib/enrichment-pack.js');
  applyPackSeries(pairs);
  const packs = pairs.map(p => JSON.parse(readFileSync(p.decisions,'utf8')).pack_id).map(pack => {
    const counts = db.prepare(`SELECT field,count(*) AS n FROM exercise_reviews WHERE pack_id=?
      AND field!='duplicate' AND decision IN ('accept','edit') AND deleted_at IS NULL GROUP BY field`).all(pack);
    const groups = db.prepare(`SELECT count(DISTINCT value) AS n FROM exercise_reviews WHERE pack_id=?
      AND field='duplicate' AND decision IN ('accept','edit') AND deleted_at IS NULL`).get(pack).n;
    return {pack_id:pack,applied:Object.fromEntries(counts.map(r => [r.field,r.n])),
      total:counts.reduce((sum,r) => sum+r.n,0),merged_groups:groups};
  });
  // What reached the canonical layer the API reads.
  const canonical = db.prepare(`SELECT count(*) AS rows, count(movement) AS movement, count(load_type) AS laterality,
    count(set_type) AS measurement, count(json_extract(muscles_norm,'$.primary_muscles')) AS primary_muscles,
    count(equipment_norm) AS equipment FROM canonical_exercises WHERE deleted_at IS NULL`).get();
  const names = Object.fromEntries(db.prepare(`SELECT locale||'.'||kind AS k,count(*) AS n FROM exercise_names
    WHERE scope='global' AND source!='catalog' AND deleted_at IS NULL GROUP BY k ORDER BY k`).all().map(r => [r.k,r.n]));
  const changes = () => db.prepare('SELECT total_changes() n').get().n;
  const before = changes();
  applyPackSeries(pairs);
  const replayChanges = changes()-before;
  console.log(JSON.stringify({packs,canonical,names,replay_changes:replayChanges},null,2));
  if (replayChanges) process.exitCode = 1;
} finally {
  db?.close();
  rmSync(scratch,{recursive:true,force:true});
}
