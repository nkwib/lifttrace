// Axe over the states the page sweep never reaches, at 390 px, in it-IT and en, dark and light:
// done set rows, superset cards with done rounds, the workout summary with its celebration chips,
// the exercise info sheet, the add-exercise sheet (Find, empty Notes, Notes with a pasted plan),
// exercise detail with history, and the settings index and sections. No axe exclusions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, openPage, goto, expectClean, closeBrowser } from './harness.mjs';

const iso = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TODAY = iso(0);
const NAMES = ['Lat machine', 'Rematore singolo', 'French press'];
// The other sections are swept (en) in flows.e2e.mjs; these are the ones with the most copy to translate.
const SETTINGS = ['appearance', 'units', 'workout', 'data'];
const MARK = /^(Mark set \d+ complete|Segna la serie \d+ come fatta)$/;
const ADD_EXERCISE = /^(Add Exercise|Aggiungi esercizio)$/;
const NOTES_TAB = /^(Notes|Note)$/;
const INFO = /^(View exercise details|Vedi dettagli esercizio|Dettagli)/;
const settle = (page) => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(400));

let server, client, lifts;
before(async () => {
  server = await startServer();
  client = await api(server, { register: true });
  for (const [key, value] of [['weightUnit', 'kg'], ['restTimerEnabled', false], ['autoCollapseCompleted', false], ['confirmExerciseRemoval', false]]) {
    await client.call('PUT', '/api/settings', { key, value });
  }
  lifts = [];
  for (const name of NAMES) lifts.push(await client.call('POST', '/api/exercises', { name, category: 'strength', primary_muscles: ['back'], equipment: ['Cable'] }));
  // History: a streak up to yesterday, lighter than today so today's top set is a PR.
  for (const k of [1, 2, 3]) await putDay(iso(k), 40, true);
});
after(async () => { await closeBrowser(); await server?.stop(); });

const sets = (weight, done) => Array.from({ length: 3 }, (_, i) => ({ weight, reps: 8, completed: done === true || (done || 0) > i }));
const row = (lift, weight, done, extra = {}) => ({ exercise_id: lift.id, exercise_name: lift.name, name: lift.name, sets: sets(weight, done), ...extra });
function putDay(day, weight, done) {
  return client.call('PUT', `/api/workout/${day}`, { name: `Workout ${day}`, exercises: lifts.map((l) => row(l, weight, done)) });
}
// Today: a single card and a superset, two of three rounds done.
const putToday = () => client.call('PUT', `/api/workout/${TODAY}`, {
  name: 'Back day',
  exercises: [
    row(lifts[0], 60, 2),
    row(lifts[1], 20, 2, { superset_id: 'ss-1', superset_size: 2 }),
    row(lifts[2], 10, 2, { superset_id: 'ss-1', superset_size: 2 }),
  ],
});

async function logRemaining(page) {
  for (let guard = 0; guard < 20; guard++) {
    const mark = page.getByRole('button', { name: MARK }).first();
    if (!(await mark.count())) return;
    await mark.click();
    await page.waitForTimeout(200);
  }
}

for (const locale of (process.env.A11Y_LOCALES || "it-IT,en-US").split(",")) {
  for (const theme of ['dark', 'light']) {
    test(`axe states ${locale} ${theme} at 390px`, async (t) => {
      await client.call('PUT', '/api/settings', { key: 'language', value: locale === 'it-IT' ? 'it' : 'en' });
      await client.call('DELETE', `/api/workout/${TODAY}`).catch(() => {});
      await putToday();
      const page = await openPage(server, client, { view: 'phone', theme, locale });
      await page.setViewportSize({ width: 390, height: 844 });
      const tag = `${locale}-${theme}`;
      const check = async (name) => { await settle(page); await expectClean(page, `a11y-${name}-${tag}`); };
      try {
        await t.test('diary: done rows and a superset with done rounds', async () => {
          await goto(page, '/');
          await page.locator('.ss-member').first().waitFor();
          assert.ok(await page.locator('.set-row.done').count() >= 2, 'done rows on screen');
          await check('diary-done');
        });

        await t.test('exercise info sheet', async () => {
          await page.getByRole('button', { name: INFO }).first().click();
          await page.locator('.sheet-backdrop').first().waitFor();
          try { await check('info-sheet'); } finally { await page.keyboard.press('Escape'); }
          await page.locator('.sheet-backdrop').waitFor({ state: 'detached' });
        });

        await t.test('add-exercise sheet: Find, Notes, Notes with a plan', async () => {
          await page.locator('.fab-primary').click();
          await page.getByRole('button', { name: ADD_EXERCISE }).last().click();
          await page.locator('.picker').waitFor();
          try {
            await check('picker-find');
            await page.getByRole('button', { name: NOTES_TAB }).click();
            await check('picker-notes');
            await page.getByRole('textbox', { name: NOTES_TAB }).fill('4x8 lat machine 50\n3x~10 tricipiti su panca');
            await page.locator('section.card').waitFor();
            await check('picker-notes-plan');
          } finally { await page.keyboard.press('Escape'); }
          await page.locator('.picker').waitFor({ state: 'detached' });
        });

        await t.test('summary sheet and celebration after the last set', async () => {
          await goto(page, '/');
          await logRemaining(page);
          await page.locator('.ws-sheet').waitFor();
          assert.ok(await page.locator('.ws-celeb-chip').count(), 'the celebration chips are on screen');
          await check('summary');
          await page.locator('.ws-close-btn').click();
          await page.locator('.ws-sheet').waitFor({ state: 'detached' });
          await check('diary-finished');
        });

        await t.test('exercise detail and history', async () => {
          await goto(page, `/exercise/${lifts[0].id}`);
          await check('exercise-detail');
        });

        await t.test('settings', async () => {
          await goto(page, '/settings');
          await check('settings');
          for (const s of SETTINGS) { await goto(page, `/settings/${s}`); await check(`settings-${s}`); }
        });
      } finally { await page.context().close(); }
    });
  }
}
