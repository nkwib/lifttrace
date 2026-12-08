// Cron example: DB_PATH=/data/lifttrace.db node server/scripts/check-catalog-media.js --limit 100
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import db from '../db.js';
import { probeMedia, recordMediaCheck } from '../lib/media-check.js';

const {values} = parseArgs({options:{limit:{type:'string',default:'100'},'interval-ms':{type:'string',default:'1000'}}});
const limit = Number(values.limit), interval = Number(values['interval-ms']);
if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(interval) || interval < 250) {
  throw new Error('Use a positive integer limit and an interval of at least 250 ms');
}
const urls = db.prepare(`SELECT url FROM catalog_media_assets GROUP BY url
  HAVING min(checked_at) IS NULL OR min(checked_at) < datetime('now','-7 days')
  ORDER BY min(checked_at),url LIMIT ?`).all(limit);
const result = {ok:0,dead:0,unknown:0,throttled:0};
for (const [i,{url}] of urls.entries()) {
  if (i) await sleep(interval);
  let status = null;
  try { status = await probeMedia(url); } catch { /* transient network failure */ }
  result[status || 'unknown']++;
  if (status === 'throttled') break;
  recordMediaCheck(url,status,new Date().toISOString().slice(0,19).replace('T',' '));
}
console.log(JSON.stringify(result));
