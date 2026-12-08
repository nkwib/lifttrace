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

for (const width of [390,360]) {
  test('owner note 3: seven blocks, committed one by one, at ' + width, async () => {
    const page = await openPage(server,client);
    try {
      await page.setViewportSize({width,height:844});
      const field = await openNote(page);
      await field.fill(NOTE3);
      const cards = page.locator('section.card');
      await cards.nth(6).waitFor();
      assert.equal(await cards.count(), 7);
      // "asap" is asked once and never blocks the commit.
      const ask = page.getByRole('group',{name:/What does “Asap” mean/i});
      await ask.waitFor();
      await expectClean(page,'paste-preview-' + width);
      await shot(page,'paste-preview',width);
      await ask.getByRole('button',{name:'As many reps as possible'}).click();
      await ask.waitFor({state:'detached'});
      // Block by block: skip the cardio, add the six others.
      await cards.nth(0).getByRole('button',{name:'Skip'}).click();
      for (let i = 1; i < 7; i++) {
        await cards.nth(i).getByRole('button',{name:'Add',exact:true}).click();
        // Focus moves on to the next block's Add, then to Done, so the keyboard never drops out of the sheet.
        const next = i < 6 ? cards.nth(i + 1).getByRole('button',{name:'Add',exact:true}) : page.getByRole('button',{name:'Done'});
        await page.waitForFunction(el => el === document.activeElement, await next.elementHandle());
      }
      await page.getByRole('button',{name:'Done'}).click();
      const rows = await logged(10);
      // rematore+trazioni, chin up+hold+abs, lat+commando, tricipiti, dip, french press
      assert.equal(rows.length, 10);
      assert.equal(rows.some(r => r.exercise_name === 'Run'), false, 'the skipped block is not added');
      const groups = new Map();
      for (const r of rows) if (r.superset_id) groups.set(r.superset_id, [...(groups.get(r.superset_id) || []), r]);
      assert.deepEqual([...groups.values()].map(g => g.length).sort(), [2, 2, 3]);
      for (const r of rows) assert.equal(r.sets.filter(s => !s.drop).length, 4, r.exercise_name);
      assert(rows.every(r => r.sets.every(s => !s.completed)), 'nothing pasted is logged as done');
      const hold = rows.find(r => r.link_kind === 'hold');
      assert.equal(hold.linked_to, rows.find(r => r.exercise_name === 'Chin up').uuid);
      const tri = rows.find(r => r.exercise_name === 'Tricipiti al cavo');
      assert.deepEqual(tri.sets.map(s => !!s.drop), [false,true,false,true,false,true,false,true]);
      await page.keyboard.press('Escape');
      await page.getByText('Rematore singolo').first().waitFor();
      await expectClean(page,'paste-diary-' + width);
      await shot(page,'paste-diary',width);
    } finally { await page.context().close(); }
  });
}

test('a pasted block with a guess goes in as read and is flagged; one with an unknown name waits', async () => {
  const page = await openPage(server,client);
  try {
    const field = await openNote(page);
    await field.fill('Squat 15x8\n\nFooBarBaz 3x8 50');
    const cards = page.locator('section.card');
    await cards.nth(1).waitFor();
    // One line per exercise; only what needs attention is a chip.
    await cards.nth(0).getByRole('button',{name:/^15x8: to check/}).waitFor();
    await cards.nth(1).getByRole('group',{name:/Can’t find “FooBarBaz”/}).waitFor();
    await expectClean(page,'paste-attention');
    await cards.nth(0).getByRole('button',{name:'Add',exact:true}).click();
    const rows = await logged(1);
    assert.deepEqual(rows.map(r => r.exercise_name), ['Squat']);
    assert.equal(rows[0].review.asks[0].kind, 'sets_or_weight');
    await cards.nth(1).getByRole('button',{name:'Add',exact:true}).click();
    await page.getByText('Pick an option above first.').waitFor();
    await page.waitForTimeout(300);
    assert.equal((await logged(0)).length, 1);
  } finally { await page.context().close(); }
});

test('a pasted block with an unknown name needs a choice before its Add; the others are not held up', async () => {
  const page = await openPage(server,client);
  try {
    const field = await openNote(page);
    await field.fill('Squat 3x5 100\n\nFooBarBaz 3x8 50\n\nLeg curl 3x10 40');
    const cards = page.locator('section.card');
    await cards.nth(2).waitFor();
    await cards.nth(1).getByRole('button',{name:'Add',exact:true}).click();
    await page.getByText('Pick an option above first.').waitFor();
    await cards.nth(0).getByRole('button',{name:'Add',exact:true}).click();
    await cards.nth(2).getByRole('button',{name:'Add',exact:true}).click();
    await cards.nth(1).getByRole('button',{name:'Skip'}).click();
    const rows = await logged(2);
    assert.deepEqual(rows.map(r => r.exercise_name), ['Squat','Leg curl']);
  } finally { await page.context().close(); }
});
