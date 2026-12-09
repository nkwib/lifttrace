import { Router } from 'express';
import { localizeDataUrl } from '../lib/image-localizer.js';
import db from '../db.js';
import { wrap } from '../logger.js';
import { requireAuth, uid, userMgmtActive } from '../middleware/auth.js';
import { visibleExercisesSql, catalogRows } from '../lib/exercise-names.js';
import { canChangeExercise } from '../lib/exercise-owner.js';
import { exerciseUsable } from '../lib/program-access.js';
import { foldText } from '../lib/search-text.js';
import { answerGone, createdBefore, rememberCreated, rowForKey } from '../lib/create-keys.js';
import { applyToBody, deleteLoses, refuseDelete, createdTimes } from '../lib/newer-wins.js';
import { syncOf } from '../lib/sync-fields.js';
import { resolveUploadSubdirPath, unlinkMediaFile } from '../lib/upload-paths.js';

import { randomUUID } from 'node:crypto';
import { pickerRows, byShownName } from '../../src/lib/catalog/picker.js';
import { aliasMatch, aliasInput, aliasId, insertAlias, deleteAlias } from '../../src/lib/catalog/names.js';

const router = Router();
router.use(requireAuth);

const EXERCISE_DIR = 'exercises';
const MEDIA_COLS = ['img_url', 'gif_url', 'video_url'];

// Uploaded media URLs of exercise rows, read before they are deleted.
function mediaUrls(rows) {
  const urls = new Set();
  for (const r of rows) for (const c of MEDIA_COLS) {
    if (resolveUploadSubdirPath(r[c], EXERCISE_DIR)) urls.add(r[c]);
  }
  return urls;
}

// After a delete: remove each uploaded file no remaining row still points at.
// Soft-deleted rows count as remaining (sync can restore them). Never throws.
function unlinkOrphanedUploads(urls) {
  for (const url of urls) {
    try {
      const used = db.prepare(
        'SELECT 1 FROM exercises WHERE img_url = ? OR gif_url = ? OR video_url = ? LIMIT 1'
      ).get(url, url, url);
      if (!used) unlinkMediaFile(url, EXERCISE_DIR);
    } catch { /* best effort: a stray file must not fail the delete */ }
  }
}

// GET /api/exercises — list with optional filters
router.get('/', wrap((req, res) => {
  const { category, equipment, search, limit, offset } = req.query;
  // Library listing — hide soft-deleted rows from pickers + browsing. Rows
  // that were cleared via Settings → Catalog stay in the table so past
  // workout_log references keep resolving (#49), but they don't belong in
  // the library UI.
  let sql = 'SELECT * FROM exercises WHERE deleted_at IS NULL';
  const params = [];

  if (category) { sql += ' AND category = ?'; params.push(category); }
  if (equipment) { sql += " AND fold(COALESCE((SELECT c.equipment_norm FROM active_exercise_links l JOIN canonical_exercises c ON c.uuid=l.canonical_uuid WHERE l.exercise_id=exercises.id), equipment)) LIKE ?"; params.push(`%${foldText(equipment)}%`); }
  if (search) {
    sql += ` AND (fold(name) LIKE ? OR ${aliasMatch})`;
    const needle = `%${foldText(search)}%`;
    params.push(needle, uid(req), needle);
  }

  // Show global + user's own exercises, excluding disabled catalogs (the
  // same library a name-only exercise is read against, lib/exercise-names.js).
  const userId = uid(req);
  const visible = visibleExercisesSql(userId);
  sql += visible.sql;
  params.push(...visible.params);

  // As the phone sorts (api-native), ties by id: the same member represents a group on both.
  sql += ' ORDER BY name COLLATE NOCASE ASC, id ASC';
  const lim = limit == null || limit === '' ? null : Number(limit);
  const off = offset == null || offset === '' ? null : Number(offset);
  if ((lim != null && !(Number.isInteger(lim) && lim >= 0)) || (off != null && !(Number.isInteger(off) && off >= 0))) {
    return res.status(400).json({ error: 'limit and offset must be non-negative integers' });
  }
  // limit=0 or absent means no cap (as before); OFFSET needs a LIMIT in SQLite.
  if (lim || off) { sql += ' LIMIT ?'; params.push(lim || -1); }
  if (off) { sql += ' OFFSET ?'; params.push(off); }

  const rows = db.prepare(sql).all(...params);
  // Parse JSON fields
  const exercises = rows.map(r => ({
    ...r,
    primary_muscles:   JSON.parse(r.primary_muscles || '[]'),
    secondary_muscles: JSON.parse(r.secondary_muscles || '[]'),
    equipment:         JSON.parse(r.equipment || '[]'),
  }));
  const listed = catalogRows(exercises, userId, req.query.locale || req.headers['accept-language']);
  // Revalidated with the ETag Express derives from the body, so an unchanged
  // library is a 304 rather than the whole catalog again. The add-exercise
  // sheet's list (view=picker) is one lean row per exercise.
  res.set('Cache-Control', 'private, no-cache');
  res.json(req.query.view === 'picker' ? byShownName(pickerRows(listed)) : listed);
}));

// GET /api/exercises/usage — per-exercise usage stats for the current user.
// Returns { [exercise_id]: { count, last_date } } where count is the number
// of distinct days the user has logged a completed set of that exercise.
// Powers the "Most used" sort + "last 3d ago" recency tag on the exercise
// list without slowing down the main list query.
router.get('/usage', wrap((req, res) => {
  const userId = uid(req);
  if (userId == null) return res.json({});
  // Scan all completed workouts once, walk the exercises JSON, accumulate
  // count + last-date per exercise id. Bounded by the user's workout log
  // size (typically a few hundred at most), fast enough to run on every
  // exercise list load without a cache.
  const rows = db.prepare(
    `SELECT date, exercises FROM workout_log
      WHERE user_id = ? AND completed = 1 AND deleted_at IS NULL
      ORDER BY date DESC`
  ).all(userId);
  const out = {};
  // Hoisted OUTSIDE the rows loop (issue #76 fix): a date can now have
  // more than one completed workout_log row, and this must still track
  // "seen this exercise on this date" across ALL of them, not just
  // within a single row's exercise list — otherwise the same exercise
  // logged in two sessions the same day double-counts as two distinct
  // days used.
  const seenOnDate = new Set();
  for (const row of rows) {
    let exs;
    try { exs = JSON.parse(row.exercises || '[]'); } catch { continue; }
    for (const ex of exs) {
      if (!ex.exercise_id) continue;
      // Only count exercises with at least one completed working set.
      const hasCompletedSet = (ex.sets || []).some(s => s.completed && !s.warmup);
      if (!hasCompletedSet) continue;
      // Distinct-day count: each exercise increments at most once per day.
      const key = `${ex.exercise_id}`;
      const dayKey = `${key}:${row.date}`;
      if (seenOnDate.has(dayKey)) continue;
      seenOnDate.add(dayKey);
      if (!out[key]) out[key] = { count: 0, last_date: row.date };
      out[key].count++;
      // Latest-date wins (rows ordered DESC, so the first hit is freshest).
      if (row.date > out[key].last_date) out[key].last_date = row.date;
    }
  }
  res.json(out);
}));

// GET /api/exercises/media-urls — flat list of every gif/img/video URL in the
// library, used by the PWA to pre-cache media for offline use. Stays above
// /:id: Express matches in registration order, so from below it this path is
// read as an exercise id and answered with a 404.
router.get('/media-urls', wrap((req, res) => {
  const userId = uid(req);
  const rows = db.prepare(
    // Live rows only — no point pre-caching media for exercises the user
    // has cleared from their library (#49).
    `SELECT gif_url, img_url, video_url FROM exercises
     WHERE deleted_at IS NULL
       AND (gif_url IS NOT NULL OR img_url IS NOT NULL OR video_url IS NOT NULL)
       ${userId != null ? 'AND (is_global = 1 OR created_by = ?)' : ''}`
  ).all(...(userId != null ? [userId] : []));
  const set = new Set();
  for (const r of rows) {
    if (r.gif_url)   set.add(r.gif_url);
    if (r.img_url)   set.add(r.img_url);
    if (r.video_url) set.add(r.video_url);
  }
  res.json({ urls: [...set] });
}));

// GET /api/exercises/:id
// Intentionally does NOT filter deleted_at — a tap on a Records row for an
// exercise the user has cleared from their library should still resolve to
// that exercise's detail page rather than a bare 404 (#49). Callers that
// want to hide soft-deleted rows filter at their own layer.
//
// Only one this account may see: the shared library, its own, one that
// reached it through a coach or its own history (exerciseUsable, the rule
// logging a set uses), or, for a coach, one an active client made or
// logged. Another member's private exercise answers 404, as if it didn't
// exist (an access audit, after cooktrace#110).
function _clientsExercise(id, coachId) {
  return !!db.prepare(
    `SELECT 1 FROM coach_clients cc
       JOIN users c ON c.id = cc.coach_id AND c.role IN ('trainer', 'admin')
       JOIN users k ON k.id = cc.client_id AND k.role = 'member'
      WHERE cc.coach_id = ? AND cc.status = 'active'
        AND (EXISTS (SELECT 1 FROM exercises e WHERE e.id = ? AND e.created_by = cc.client_id)
             OR EXISTS (SELECT 1 FROM workout_log w, json_each(CASE WHEN json_valid(w.exercises) AND json_type(w.exercises) = 'array' THEN w.exercises ELSE '[]' END) je
                         WHERE w.user_id = cc.client_id AND CAST(json_extract(je.value, '$.exercise_id') AS INTEGER) = ?))
      LIMIT 1`
  ).get(coachId, id, id);
}

router.get('/:id', wrap((req, res) => {
  const id = parseInt(req.params.id);
  const row = db.prepare('SELECT * FROM exercises WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Exercise not found' });
  const u = uid(req);
  if (u != null && !exerciseUsable(id, u, row) && !_clientsExercise(id, u)) {
    return res.status(404).json({ error: 'Exercise not found' });
  }
  row.primary_muscles   = JSON.parse(row.primary_muscles || '[]');
  row.secondary_muscles = JSON.parse(row.secondary_muscles || '[]');
  row.equipment         = JSON.parse(row.equipment || '[]');
  res.json(catalogRows([row], u, req.query.locale || req.headers['accept-language'])[0]);
}));

router.post('/:id/aliases', wrap((req, res) => {
  const owner = uid(req);
  const visible = visibleExercisesSql(owner);
  const exercise = db.prepare(`SELECT id FROM exercises WHERE id=? AND deleted_at IS NULL${visible.sql}`).get(req.params.id,...visible.params);
  if (!exercise) return res.status(404).json({error:'Exercise not found'});
  const alias = aliasInput(req.body);
  if (!alias) return res.status(400).json({error:'A locale and a name of 1 to 200 characters are required'});
  const existing = db.prepare(`SELECT * FROM exercise_names WHERE exercise_id=? AND locale=? AND fold=?
    AND scope='user' AND user_id IS ? AND deleted_at IS NULL`).get(exercise.id,alias.locale,alias.fold,owner);
  if (existing) return res.json(existing);
  const id = aliasId(owner,req.body.client_key,randomUUID);
  const prior = db.prepare("SELECT * FROM exercise_names WHERE id=? AND exercise_id=? AND scope='user' AND user_id IS ?").get(id,exercise.id,owner);
  if (prior) return res.json(prior);
  if (db.prepare('SELECT 1 FROM exercise_names WHERE id=?').get(id)) return res.status(409).json({error:'This client_key names another alias'});
  db.prepare(insertAlias).run(id,exercise.id,alias.locale,alias.text,alias.fold,owner);
  res.status(201).json(db.prepare('SELECT * FROM exercise_names WHERE id=?').get(id));
}));

router.delete('/:id/aliases/:alias', wrap((req,res) => {
  db.prepare(deleteAlias).run(req.params.alias, req.params.id, uid(req));
  res.json({ok:true});
}));

// One of the three known load types, or null if the caller sent
// something else (unknown values become "unset" at the library level
// rather than corrupting the column).
const _LOAD_TYPES = new Set(['bilateral', 'paired', 'unilateral']);
function _cleanLoadType(v) {
  if (v == null || v === '') return null;
  return _LOAD_TYPES.has(v) ? v : null;
}
// Set type (issue #89), same whitelist-or-unset treatment as load_type.
function _cleanSetType(v) {
  return v === 'reps' || v === 'time' || v === 'distance' || v === 'calories' ? v : null;
}

// POST /api/exercises — create custom exercise
router.post('/', wrap((req, res) => {
  const { category, primary_muscles, secondary_muscles, equipment, instructions, tips, video_url, load_type, set_type } = req.body;
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  // A picture chosen with no connection arrives embedded in the row; it
  // becomes a file here, so everything downstream sees an ordinary path.
  const img_url = localizeDataUrl(req.body?.img_url);
  const gif_url = localizeDataUrl(req.body?.gif_url);
  if (!name) return res.status(400).json({ error: 'Name required' });
  // Sent again after its answer was lost: the exercise it made (create-keys.js).
  const before = createdBefore(req, uid(req), 'exercises');
  if (before?.gone) return answerGone(res);
  const result = before ? null : db.prepare(
    `INSERT INTO exercises (name, category, primary_muscles, secondary_muscles, equipment, instructions, tips, img_url, gif_url, video_url, load_type, set_type, source, is_global, created_by, field_times)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'custom', 0, ?, ?)`
  ).run(
    name, category || null,
    JSON.stringify(primary_muscles || []),
    JSON.stringify(secondary_muscles || []),
    JSON.stringify(equipment || []),
    instructions || null, tips || null,
    img_url || null, gif_url || null, video_url || null,
    _cleanLoadType(load_type),
    _cleanSetType(set_type),
    uid(req),
    createdTimes(req)
  );
  if (result) rememberCreated(req, uid(req), 'exercises', result.lastInsertRowid);
  const exercise = before || db.prepare('SELECT * FROM exercises WHERE id = ?').get(result.lastInsertRowid);
  exercise.primary_muscles   = JSON.parse(exercise.primary_muscles || '[]');
  exercise.secondary_muscles = JSON.parse(exercise.secondary_muscles || '[]');
  exercise.equipment         = JSON.parse(exercise.equipment || '[]');
  res.json(exercise);
}));

// PUT /api/exercises/:id
router.put('/:id', wrap((req, res) => {
  const id = parseInt(req.params.id);
  // Filter on deleted_at so a soft-deleted (cleared) exercise cannot be
  // edited — the picker doesn't surface it, so this path shouldn't be
  // reachable in normal use, but block it defensively (#49).
  const existing = db.prepare('SELECT * FROM exercises WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing) return res.status(404).json({ error: 'Exercise not found' });
  // Only your own custom exercises. A library exercise is shared by everyone,
  // and someone else's is theirs; this used to accept both (see
  // lib/exercise-owner.js). Another user's reads as not found, since you
  // cannot see it either.
  if (Number(existing.is_global) !== 0) {
    return res.status(403).json({ error: 'Library exercises are shared, so they cannot be edited.' });
  }
  if (!canChangeExercise(existing, uid(req))) return res.status(404).json({ error: 'Exercise not found' });
  // The newer edit of each field stays (lib/newer-wins.js); the pictures
  // and video go together.
  const body = { ...req.body };
  const JSON_FIELDS = new Set(['primary_muscles', 'secondary_muscles', 'equipment']);
  const times = applyToBody(req, existing, body, {
    ...syncOf('exercises'),
    current: f => (JSON_FIELDS.has(f) ? JSON.parse(existing[f] || '[]') : existing[f]),
  });
  const { primary_muscles, secondary_muscles, equipment, load_type, set_type } = body;
  // Trimmed; blank keeps the current name.
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  // Omitted keeps the stored value; an explicit null (or '') clears it, as in Local mode.
  const next = (f, v = body[f]) => (v === undefined ? existing[f] : (v || null));
  // A picture chosen with no connection arrives embedded in the row; it
  // becomes a file here, so everything downstream sees an ordinary path.
  const category = next('category');
  const instructions = next('instructions');
  const tips = next('tips');
  const img_url = next('img_url', localizeDataUrl(body.img_url));
  const gif_url = next('gif_url', localizeDataUrl(body.gif_url));
  const video_url = next('video_url');
  // set_type follows the same omitted/null/explicit rules as load_type.
  const nextSetType = set_type === undefined
    ? existing.set_type
    : (set_type === null ? null : _cleanSetType(set_type));
  // load_type: an explicit null clears the library-level default (back
  // to unset), an omitted key leaves the existing value, and 'bilateral' /
  // 'paired' / 'unilateral' set it explicitly.
  const nextLoadType = load_type === undefined
    ? existing.load_type
    : (load_type === null ? null : _cleanLoadType(load_type));
  db.prepare(
    `UPDATE exercises SET name=?, category=?, primary_muscles=?, secondary_muscles=?, equipment=?,
     instructions=?, tips=?, img_url=?, gif_url=?, video_url=?, load_type=?, set_type=?, field_times=? WHERE id=?`
  ).run(
    name || existing.name, category,
    JSON.stringify(primary_muscles || JSON.parse(existing.primary_muscles || '[]')),
    JSON.stringify(secondary_muscles || JSON.parse(existing.secondary_muscles || '[]')),
    JSON.stringify(equipment || JSON.parse(existing.equipment || '[]')),
    instructions, tips, img_url, gif_url, video_url,
    nextLoadType,
    nextSetType,
    times,
    id
  );
  // A removed or replaced upload is deleted unless another row still uses it.
  unlinkOrphanedUploads(mediaUrls([existing]));
  const updated = db.prepare('SELECT * FROM exercises WHERE id = ?').get(id);
  updated.primary_muscles   = JSON.parse(updated.primary_muscles || '[]');
  updated.secondary_muscles = JSON.parse(updated.secondary_muscles || '[]');
  updated.equipment         = JSON.parse(updated.equipment || '[]');
  res.json(updated);
}));

// DELETE /api/exercises/custom/all — bulk-delete every custom exercise the
// user created. Must be declared BEFORE the generic /:id route so Express
// doesn't route '/custom' through the id handler.
// Without user accounts (uid() null) the one operator's exercises have no
// maker, as everywhere else (lib/exercise-owner.js); this used to refuse them.
router.delete('/custom/all', wrap((req, res) => {
  const userId = uid(req);
  const where = "FROM exercises WHERE is_global = 0 AND source = 'custom' AND created_by IS ?";
  let urls = new Set();
  try { urls = mediaUrls(db.prepare(`SELECT img_url, gif_url, video_url ${where}`).all(userId)); } catch { /* best effort */ }
  const r = db.prepare(`DELETE ${where}`).run(userId);
  unlinkOrphanedUploads(urls);
  res.json({ ok: true, removed: r.changes });
}));

// DELETE /api/exercises/:id
router.delete('/:id', wrap((req, res) => _deleteExercise(req, res, parseInt(req.params.id))));

// DELETE /api/exercises/by-key/:key  the exercise a create with this
// client_key made, deleted before its maker learned its id (create-keys.js
// rowForKey). Made by no create yet: one arriving later makes nothing.
router.delete('/by-key/:key', wrap((req, res) => {
  const found = rowForKey(uid(req), 'exercises', req.params.key);
  if (!found) return res.status(400).json({ error: 'client_key required' });
  if (found.id == null) return res.json({ ok: true, by_key: true, deleted: false });
  return _deleteExercise(req, res, found.id, { by_key: true });
}));

function _deleteExercise(req, res, id, extra = {}) {
  const row = db.prepare('SELECT * FROM exercises WHERE id = ?').get(id);
  // Already gone (or cleared: soft-deleted) is still a success, so a delete
  // replayed from a phone or the offline queue does not come back as a
  // refusal, or as "kept".
  if (!row || row.deleted_at) return res.json({ ok: true, ...extra });
  // Only your own custom exercises; this used to delete anyone's by id.
  if (!canChangeExercise(row, uid(req))) return res.status(404).json({ error: 'Exercise not found' });
  const later = deleteLoses(req, row);
  if (later) return refuseDelete(res, row, later);
  db.prepare('DELETE FROM exercises WHERE id = ?').run(id);
  unlinkOrphanedUploads(mediaUrls([row]));
  res.json({ ok: true, ...extra });
}

// ── Catalog source management ────────────────────────────────────────────────

// GET /api/exercises/sources — list every source + how many rows it has + enabled status
router.get('/sources/list', wrap(async (req, res) => {
  const { listSourceStatus } = await import('../exercise-sources/index.js');
  const sources = listSourceStatus();
  const userId = uid(req);
  // Add enabled/disabled status per source
  for (const src of sources) {
    if (src.count > 0) {
      const disabled = userId
        ? db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = ?").get(userId, `catalog_disabled_${src.id}`)
        : null;
      src.enabled = !disabled?.value || disabled.value === 'false';
    } else {
      src.enabled = true;
    }
  }
  // Sort alphabetically by name
  sources.sort((a, b) => a.name.localeCompare(b.name));
  res.json(sources);
}));

// POST /api/exercises/sources/toggle — enable/disable a source
// Importing a source into the shared library, or clearing one out of it,
// changes the catalog for every user at once, so it is the admin's to do.
// Any signed-in member could, including wiping all of wger for everyone.
// With user management off there is one person, and they are the admin.
// Turning a source on or off stays per user, below, and anyone may import
// a catalog of their own through /exercise-import.
function requireLibraryAdmin(req, res, next) {
  if (!userMgmtActive() || req.user?.role === 'admin') return next();
  return res.status(403).json({ error: 'Only an admin can change the shared exercise library.' });
}

router.post('/sources/toggle', wrap((req, res) => {
  const { source, enabled } = req.body || {};
  if (!source) return res.status(400).json({ error: 'source required' });
  const userId = uid(req);
  const key = `catalog_disabled_${source}`;
  if (userId) {
    if (enabled) {
      db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key = ?').run(userId, key);
    } else {
      db.prepare('INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)').run(userId, key, 'true');
    }
  }
  res.json({ ok: true });
}));

// POST /api/exercises/sources/import — import a single source
// body: { source: 'wger' | 'free-db' | 'exercisedb', apiKey?: string }
router.post('/sources/import', requireLibraryAdmin, wrap(async (req, res) => {
  const { importSource } = await import('../exercise-sources/index.js');
  const { source, apiKey } = req.body || {};
  if (!source) return res.status(400).json({ error: 'source required' });
  try {
    const count = await importSource(source, { apiKey });
    res.json({ ok: true, count });
  } catch(e) {
    res.status(400).json({ error: e.message });
  }
}));

// POST /api/exercises/sources/clear — remove every globally-seeded row from a source
// body: { source: 'wger' }
router.post('/sources/clear', requireLibraryAdmin, wrap(async (req, res) => {
  const { clearSource } = await import('../exercise-sources/index.js');
  const { source } = req.body || {};
  if (!source) return res.status(400).json({ error: 'source required' });
  const removed = clearSource(source);
  res.json({ ok: true, removed });
}));

// Legacy endpoint kept for back-compat with the existing Settings sync button
router.post('/sync-wger', requireLibraryAdmin, wrap(async (req, res) => {
  const { importSource } = await import('../exercise-sources/index.js');
  const count = await importSource('wger');
  res.json({ ok: true, count });
}));

export default router;
