import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({options:{
  db:{type:'string'}, packs:{type:'string'}, decisions:{type:'string'}, 'review-page':{type:'string'},
}});
if (Object.keys(values).length !== 4) {
  throw new Error('Usage: node server/scripts/enrichment-dry-run.js --db DB --packs DIR --decisions JSON --review-page HTML');
}
const scratch = mkdtempSync(join(tmpdir(),'lifttrace-review-'));
let db;
try {
  process.env.DB_PATH = join(scratch,'copy.db');
  const original = new Database(values.db,{readonly:true,fileMustExist:true});
  try { await original.backup(process.env.DB_PATH); } finally { original.close(); }
  ({default:db} = await import('../db.js'));
  const {applyPackFiles} = await import('../lib/enrichment-pack.js');
  const apply = () => applyPackFiles(values.packs,values.decisions,values['review-page']);
  apply();
  const pack = JSON.parse(readFileSync(values.decisions,'utf8')).pack_id;
  const counts = db.prepare(`SELECT field,count(*) AS n FROM exercise_reviews WHERE pack_id=?
    AND field!='duplicate' AND decision IN ('accept','edit') AND deleted_at IS NULL GROUP BY field`).all(pack);
  const groups = db.prepare(`SELECT count(DISTINCT value) AS n FROM exercise_reviews WHERE pack_id=?
    AND field='duplicate' AND decision IN ('accept','edit') AND deleted_at IS NULL`).get(pack).n;
  const changes = () => db.prepare('SELECT total_changes() n').get().n;
  const before = changes();
  apply();
  const replayChanges = changes()-before;
  console.log(JSON.stringify({pack_id:pack,applied:Object.fromEntries(counts.map(r => [r.field,r.n])),
    total:counts.reduce((sum,r) => sum+r.n,0),merged_groups:groups,replay_changes:replayChanges},null,2));
  if (replayChanges) process.exitCode = 1;
} finally {
  db?.close();
  rmSync(scratch,{recursive:true,force:true});
}
