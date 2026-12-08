import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const {default:db} = await import('../server/db.js');
const {catalogRows} = await import('../server/lib/exercise-names.js');

test('linked media retain URL-specific credits, disabled and dead donors drop out', async () => {
  db.exec(`INSERT INTO exercises(id,name,is_global,source,external_id,img_url,gif_url) VALUES
    (1,'No picture',1,'wger',8,'old-image',NULL),(2,'Positions',1,'free-db','bench','start.jpg','end.jpg'),
    (3,'Animation',1,'exercisedb-oss','oss',NULL,'demo.gif'),(4,'Other pair',1,'free-db','other','other-start.jpg','other-end.jpg');
    INSERT INTO canonical_exercises(uuid,slug) VALUES('u','lift');
    INSERT INTO exercise_links(canonical_uuid,source,external_id,exercise_id)
      SELECT 'u',source,external_id,id FROM exercises;
    INSERT INTO exercise_media(id,exercise_id,kind,url,source,source_url,author,license,is_main) VALUES
      ('a',1,'still','photo','wger','source','Artist','CC0',1),('b',1,'video','video.mp4','wger','source','Director','CC-BY-SA 4',0);
    INSERT INTO users(id,username,password_hash) VALUES(5,'test','x');`);
  const row = () => catalogRows([db.prepare('SELECT * FROM exercises WHERE id=1').get()],5,'en')[0];
  const initial = row();
  assert.equal(initial.img_url,'old-image');
  assert.equal(initial.media.still.url,'start.jpg');
  assert.equal(initial.media.end.url,'end.jpg');
  assert.equal(initial.media.animation.license,'unknown');
  assert.equal(initial.media.video.author,'Director');
  assert.equal(initial.media.still.license,'Unlicense');
  assert.ok(initial.credits.some(c => c.url==='video.mp4' && c.source_url==='source'));
  db.exec("INSERT INTO user_settings(user_id,key,value) VALUES(5,'catalog_disabled_exercisedb-oss','true')");
  assert.equal(row().media.animation,null);
  db.exec("UPDATE exercises SET deleted_at='gone' WHERE id=4");
  const {recordMediaCheck} = await import('../server/lib/media-check.js');
  recordMediaCheck('start.jpg','dead','2026-01-01');
  assert.equal(row().media.still.url,'photo');
  assert.equal(row().media.start,null);
  assert.equal(row().media.end,null);
  recordMediaCheck('photo','dead','2026-01-01');
  assert.equal(row().media.still,null);
  assert.equal(db.prepare('SELECT count(*) n FROM exercises').get().n,4);
});

test('liveness uses a Range GET and drops the body, leaving transient failures retryable', async () => {
  const {probeMedia} = await import('../server/lib/media-check.js');
  const seen = [];
  const response = status => async (url,options) => {
    seen.push([url.hostname,options.method,options.headers.Range]);
    return {ok:status<300,status,body:{cancel:async()=>seen.push('closed')}};
  };
  const url = 'https://static.exercisedb.dev/media/example.gif';
  for (const [status,state] of [[206,'ok'],[200,'ok'],[404,'dead'],[410,'dead'],[429,'throttled'],[503,null]]) {
    assert.equal(await probeMedia(url,response(status)),state);
    assert.deepEqual(seen.splice(0),[['static.exercisedb.dev','GET','bytes=0-0'],'closed']);
  }
  assert.equal(await probeMedia('https://example.com/image',response(200)),null);
  assert.deepEqual(seen,[]);
});

test('catalog rows display the chosen media, custom rows keep their own URL fields', async () => {
  const {displayMedia} = await import('../src/lib/catalog/media.js');
  const asset = url => ({url});
  assert.deepEqual(displayMedia({source:'wger',img_url:'own',media:{still:asset('start'),end:asset('end'),animation:asset('a.gif'),video:asset('v.mp4')}}),
    {img_url:'start',gif_url:'end',video_url:'v.mp4'});
  assert.deepEqual(displayMedia({source:'wger',media:{still:asset('photo'),end:null,animation:asset('a.gif'),video:null}}),
    {img_url:'photo',gif_url:'a.gif',video_url:undefined});
  const custom = {source:null,img_url:'mine.jpg',gif_url:'mine.gif',media:{still:null,end:null,animation:null,video:null}};
  assert.equal(displayMedia(custom),custom);
  assert.deepEqual(displayMedia(null),{});
});
