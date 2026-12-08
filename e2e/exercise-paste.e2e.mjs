import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer, api, openPage, goto, expectClean, closeBrowser } from './harness.mjs';

let server, client;
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// The owner's note 3, verbatim (scripts/fixtures/workout-notation/corpus.json, owner-03).
const NOTE3 = '1km run\n4 ss\n(\n 5 rematore singolo @ 27.5\n 5 trazioni larghe\n)\n4 ss\n(\n 6 chin up\n 5 sec isometria\n 20 abs declinati @ 20kg\n)\n4 ss\n(\n 8 lat machine @ 50\n 30" commando\n)\n4 ss (\n Tricipiti al cavo 50kg\n Asap 30kg\n)\n4 ss (\n Dip Parallele 6\n\n)\n4 ss (\n 6 french press 10kg\n Asap 8kg\n)';
const NAMES = ['Run','Rematore singolo','Trazioni larghe','Chin up','Abs declinati','Lat machine','Commando','Tricipiti al cavo','Dip Parallele','French press','Squat','Leg curl'];

before(async () => {
  server = await startServer();
  client = await api(server, { register:true });
  for (const name of NAMES) await client.call('POST','/api/exercises',{name,equipment:['Machine'],category:'other'});
  await client.call('PUT','/api/settings',{key:'weightUnit',value:'kg'});
});
beforeEach(async () => {
  await client.call('DELETE','/api/workout/' + today()).catch(() => {});
  // What the user taught the Note tab in an earlier test is forgotten.
  await client.call('PUT','/api/settings',{key:'noteDialect',value:{}});
  await client.call('PUT','/api/settings',{key:'exerciseAliases',value:{}});
});
after(async () => { await closeBrowser(); await server?.stop(); });

async function shot(page, name, width) {
  if (!process.env.PICKER_SHOTS || width !== 390) return;
  mkdirSync(process.env.PICKER_SHOTS, {recursive:true});
  await page.screenshot({path:process.env.PICKER_SHOTS + '/' + name + '.png', scale:'css'});
}
const logged = async (count) => {
  for (let i = 0; i < 60; i++) {
    const rows = (await client.call('GET','/api/workout/' + today()))?.workout?.exercises || [];
    if (rows.length >= count) return rows;
    await new Promise(r => setTimeout(r, 100));
  }
  return (await client.call('GET','/api/workout/' + today()))?.workout?.exercises || [];
};
async function openNote(page) {
  await goto(page,'/');
  await page.getByRole('button',{name:'Add Exercise'}).first().click();
  await page.getByRole('button',{name:'Notes'}).click();
  return page.getByRole('textbox',{name:'Notes'});
}

const primary = (page) => page.locator('.note .foot .btn-primary');
const dots = (page) => page.locator('.stepper i');
// The step's button takes focus after each Add or Skip, so the keyboard never drops out of the sheet.
const focused = async (page, loc) => page.waitForFunction(el => el === document.activeElement, await loc.elementHandle());

for (const width of [390,360]) {
  test('owner note 3: a stepper of seven blocks, one at a time, at ' + width, async () => {
    const page = await openPage(server,client);
    try {
      await page.setViewportSize({width,height:844});
      const field = await openNote(page);
      await field.fill(NOTE3);
      // The 1 km run is a block of its own: seven steps (run + six supersets), one card at a time.
      await page.locator('section.card').waitFor();
      assert.equal(await dots(page).count(), 7);
      assert.equal(await page.locator('section.card').count(), 1);
      await page.locator('section.card').getByText('Block 1 of 7').waitFor();
      assert.equal(await page.locator('.later li').count(), 6, 'the later blocks are listed');
      // "asap" is asked once and does not hold a block.
      const ask = page.getByRole('group',{name:/What does “Asap” mean/i});
      await ask.waitFor();
      await expectClean(page,'paste-stepper-' + width);
      await shot(page,'stepper-first',width);
      await ask.getByRole('button',{name:'As many reps as possible'}).click();
      await ask.waitFor({state:'detached'});
      // Skip block: the run is not added, and its dot says so.
      await page.getByRole('button',{name:'Skip block'}).click();
      await page.locator('section.card').getByText('Block 2 of 7').waitFor();
      assert.match(await dots(page).nth(0).getAttribute('class'), /\bskipped\b/);
      assert.match(await dots(page).nth(1).getAttribute('class'), /\bcur\b/);
      await focused(page, primary(page));
      for (let n = 2; n <= 7; n++) {
        await page.getByRole('button',{name:'Add block'}).click();
        if (n < 7) { await page.locator('section.card').getByText(`Block ${n + 1} of 7`).waitFor(); await focused(page, primary(page)); }
      }
      // The end: nothing left to step through, and Done closes the sheet.
      await page.getByText('All blocks reviewed.',{exact:true}).waitFor();
      assert.deepEqual(await dots(page).count(), 0);
      assert.match(await page.locator('.note .foot .added').textContent(), /(?<!\d)9 added$/, 'the counter counts the exercises, not their linked rows');
      const done = page.getByRole('button',{name:'Done'});
      await focused(page, done);
      await expectClean(page,'paste-stepper-end-' + width);
      await shot(page,'stepper-end',width);
      await done.click();
      await page.locator('.picker').waitFor({state:'detached'});
      const rows = await logged(10);
      // rematore+trazioni, chin up+hold+abs, lat+commando, tricipiti, dip, french press
      assert.equal(rows.length, 10);
      assert.equal(rows.some(r => r.exercise_name === 'Run'), false, 'the skipped block is not added');
      assert(rows.every(r => !r.review), 'nothing from a paste is flagged for a check');
      const groups = new Map();
      for (const r of rows) if (r.superset_id) groups.set(r.superset_id, [...(groups.get(r.superset_id) || []), r]);
      assert.deepEqual([...groups.values()].map(g => g.length).sort(), [2, 2, 3]);
      for (const r of rows) assert.equal(r.sets.filter(s => !s.drop).length, 4, r.exercise_name);
      assert(rows.every(r => r.sets.every(s => !s.completed)), 'nothing pasted is logged as done');
      const hold = rows.find(r => r.link_kind === 'hold');
      assert.equal(hold.linked_to, rows.find(r => r.exercise_name === 'Chin up').uuid);
      const tri = rows.find(r => r.exercise_name === 'Tricipiti al cavo');
      assert.deepEqual(tri.sets.map(s => !!s.drop), [false,true,false,true,false,true,false,true]);
      await page.getByText('Rematore singolo').first().waitFor();
      await expectClean(page,'paste-diary-' + width);
      await shot(page,'paste-diary',width);
    } finally { await page.context().close(); }
  });
}

test('a pasted block with a guess cannot be added until it is answered; Skip block leaves one out', async () => {
  const page = await openPage(server,client);
  try {
    await page.setViewportSize({width:390,height:844});
    const field = await openNote(page);
    await field.fill('Squat 15x8\n\nFooBarBaz 3x8 50\n\nLeg curl 3x10 40');
    await page.locator('section.card').getByText('Block 1 of 3').waitFor();
    assert.equal(await dots(page).count(), 3);
    // The amber reading holds the block: the primary says how many are open, in the warning style.
    const ask = page.getByRole('group',{name:'“15x8”: what do you mean?'});
    await ask.waitFor();
    await page.getByRole('button',{name:'Resolve 1'}).waitFor();
    assert.match(await primary(page).getAttribute('class'), /\bwarn\b/);
    assert.equal(await ask.locator('[aria-pressed="true"]').count(), 0, 'the likely answer is marked, not taken');
    await expectClean(page,'paste-resolve');
    await shot(page,'stepper-resolve',390);
    await primary(page).click();
    // Resolve jumps to the open question; nothing goes in.
    await page.waitForFunction(() => !!document.activeElement?.closest('.ask'));
    await page.waitForTimeout(300);
    assert.equal((await logged(0)).length, 0);
    await ask.getByRole('button',{name:'15 sets × 8 reps'}).click();
    await page.getByRole('button',{name:'Add block'}).click();
    // An unknown name holds its block too; Skip block leaves it out.
    await page.locator('section.card').getByText('Block 2 of 3').waitFor();
    await page.getByRole('button',{name:'Resolve 1'}).waitFor();
    await page.getByRole('group',{name:/Can’t find “FooBarBaz”/}).waitFor();
    await page.getByRole('button',{name:'Skip block'}).click();
    await page.locator('section.card').getByText('Block 3 of 3').waitFor();
    await page.getByRole('button',{name:'Add block'}).click();
    await page.getByRole('button',{name:'Done'}).waitFor();
    assert.deepEqual(await dots(page).count(), 0);
    const rows = await logged(2);
    assert.deepEqual(rows.map(r => r.exercise_name), ['Squat','Leg curl']);
    assert.deepEqual([rows[0].sets.length, rows[0].sets[0].reps], [15, 8], 'the answer is what went in');
    assert(rows.every(r => !r.review), 'answered before it went in: no Check flag');
  } finally { await page.context().close(); }
});

test('a unit or a stray number: each answer gives its own entry', async () => {
  const page = await openPage(server,client);
  try {
    const field = await openNote(page);
    const line = async (text, question, answer) => {
      await field.fill(text);
      const ask = page.getByRole('group',{name:question});
      await ask.getByRole('button',{name:answer,exact:true}).click();
      await page.waitForFunction(() => !document.querySelector('.chip.amber'));
      await field.press('Enter');
      await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    };
    await line('Squat 3x10 60s', '“60s”: what do you mean?', '60 seconds');
    await line('Squat 3x10 60s', '“60s”: what do you mean?', '60 kg');
    await line('Squat 3x8 60 70', '“70”: what do you mean?', '70 reps');
    await line('Squat 3x8 60 70', '“70”: what do you mean?', 'Not a number to log');
    const rows = await logged(4);
    const got = rows.map(r => [r.sets[0].weight || 0, r.sets[0].reps, r.notes || '']);
    assert.deepEqual(got, [[0, 10, '60 s'], [60, 10, ''], [60, 70, ''], [60, 8, '']]);
  } finally { await page.context().close(); }
});
