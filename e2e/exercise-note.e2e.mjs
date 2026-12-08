import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer, api, openPage, goto, expectClean, closeBrowser } from './harness.mjs';

let server, client;
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
before(async () => {
  server = await startServer();
  client = await api(server, { register:true });
  for (const [name, equipment, category] of [['Lat machine','Cable','back'],['Leg extension','Machine','legs'],['Leg press','Machine','legs'],['Seated leg curl','Machine','legs']]) {
    await client.call('POST','/api/exercises',{name,equipment:[equipment],category});
  }
  await client.call('PUT','/api/settings',{key:'weightUnit',value:'kg'});
});
// Every test starts on an empty day, where the diary's own Add Exercise button is.
beforeEach(async () => { await client.call('DELETE','/api/workout/' + today()).catch(() => {}); });
after(async () => { await closeBrowser(); await server?.stop(); });

async function shot(page, name, width) {
  if (!process.env.PICKER_SHOTS || width !== 390) return;
  mkdirSync(process.env.PICKER_SHOTS, {recursive:true});
  await page.screenshot({path:process.env.PICKER_SHOTS + '/' + name + '.png', scale:'css'});
}
const logged = async (count) => {
  // The diary saves a moment after the tap: wait until it is there.
  for (let i = 0; i < 50; i++) {
    const rows = (await client.call('GET','/api/workout/' + today()))?.workout?.exercises || [];
    if (count == null || rows.length >= count) return rows;
    await new Promise(r => setTimeout(r, 100));
  }
  return (await client.call('GET','/api/workout/' + today()))?.workout?.exercises || [];
};

async function openNote(page) {
  await goto(page,'/');
  const open = page.getByRole('button',{name:'Add Exercise'}).first();
  const opener = await open.elementHandle();
  await open.click();
  await page.getByRole('button',{name:'Notes'}).click();
  const field = page.getByRole('textbox',{name:'Notes'});
  assert(await field.evaluate(el => el === document.activeElement), 'the field has focus on the Note tab');
  return { opener, field };
}

for (const width of [390,360]) {
  test('one line: chips, add with the plan, axe at ' + width, async () => {
    const page = await openPage(server,client);
    try {
      await page.setViewportSize({width,height:844});
      const { field } = await openNote(page);
      const requests = [];
      page.on('request', r => { if (!r.url().startsWith('data:')) requests.push(r.url()); });
      await field.fill('4x8 lat machine @50');
      await page.locator('.chip.green', { hasText: 'Lat machine' }).waitFor();
      await expectClean(page,'note-line-' + width);
      await shot(page,'note-line',width);
      assert.deepEqual(requests, [], 'typing a line sends nothing');
      await field.press('Enter');
      await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
      const rows = await logged(1);
      assert.equal(rows.length, 1);
      const e = rows.at(-1);
      assert.equal(e.exercise_name, 'Lat machine');
      assert.deepEqual(e.sets.map(s => [s.reps, s.weight, !!s.completed]), Array(4).fill([8,50,false]));
    } finally { await page.context().close(); }
  });
}

test('a name read as a guess asks once, with inline choices, and is remembered', async () => {
  const page = await openPage(server,client);
  try {
    const { field } = await openNote(page);
    await field.fill('Lex ext 3x8 25kg');
    const chip = page.getByRole('button',{name:/^Lex ext: to check, now Leg extension/});
    await chip.waitFor();
    await expectClean(page,'note-amber');
    await shot(page,'note-amber',390);
    const which = page.getByRole('group',{name:/Which exercise/});
    // The guess is the answer Add would use, marked as such.
    assert.equal(await which.getByRole('button',{name:'Leg extension'}).getAttribute('aria-pressed'), 'true');
    await which.getByRole('button',{name:'Leg extension'}).click();
    await page.locator('.chip.green',{hasText:'Leg extension'}).waitFor();
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    const e = (await logged(1)).at(-1);
    assert.equal(e.exercise_name, 'Leg extension');
    assert.equal(e.sets.length, 3);
    // Asked once: the same words now resolve with no question.
    await field.fill('Lex ext 3x8 25kg');
    await page.locator('.chip.green',{hasText:'Leg extension'}).waitFor();
    assert.equal(await page.getByRole('group',{name:/Which exercise/}).count(), 0);
  } finally { await page.context().close(); }
});

test('15x8 is an amber question; the answer sets the plan', async () => {
  const page = await openPage(server,client);
  try {
    const { field } = await openNote(page);
    await field.fill('Leg press 15x8');
    const ask = page.getByRole('group',{name:/what do you mean/});
    await ask.waitFor();
    await ask.getByRole('button',{name:'15 kg × 8 reps'}).click();
    await page.locator('.chip.amber').waitFor({state:'detached'});
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    const e = (await logged(1)).at(-1);
    assert.equal(e.exercise_name, 'Leg press');
    assert.deepEqual([e.sets[0].weight, e.sets[0].reps], [15,8]);
  } finally { await page.context().close(); }
});

test('an unknown name holds the Add until it is picked, created or left out', async () => {
  const page = await openPage(server,client);
  try {
    const { field } = await openNote(page);
    await field.fill('FooBarBaz 3x8 50');
    await page.getByRole('button',{name:/^FooBarBaz: unknown exercise/}).waitFor();
    await expectClean(page,'note-red');
    await page.getByRole('button',{name:'Add',exact:true}).click();
    await page.getByText('Pick an option above first.').waitFor();
    assert.equal((await logged()).length, 0);
  } finally { await page.context().close(); }
});

test('a guess goes in as read; the diary\'s Check asks again and re-plans the entry', async () => {
  const page = await openPage(server,client);
  try {
    const { field } = await openNote(page);
    await field.fill('Leg press 15x8');
    await page.getByRole('group',{name:/what do you mean/}).waitFor();
    // Amber does not hold the Add back: the suggested reading goes in, flagged, and a toast says what was assumed.
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    await page.locator('.toast', {hasText:'Read as 15 kg × 8 reps'}).getByRole('button',{name:'Undo'}).waitFor();
    let e = (await logged(1)).at(-1);
    assert.deepEqual([e.sets.length, e.sets[0].weight, e.sets[0].reps], [1, 15, 8]);
    assert.equal(e.review.asks[0].kind, 'sets_or_weight');
    await page.keyboard.press('Escape');
    await page.locator('.picker').waitFor({state:'detached'});
    const check = page.getByRole('button',{name:/^Check what was read/});
    await check.click();
    const ask = page.getByRole('group',{name:/what do you mean/});
    await ask.waitFor();
    await expectClean(page,'note-review');
    await shot(page,'note-review',390);
    assert.equal(await ask.getByRole('button',{name:/^15 kg × 8 reps/}).getAttribute('aria-pressed'), 'true');
    await ask.getByRole('button',{name:/^15 sets × 8 reps/}).click();
    for (let i = 0; i < 50 && (e.sets.length !== 15); i++) { await new Promise(r => setTimeout(r, 100)); e = (await logged(1)).at(-1); }
    assert.equal(e.sets.length, 15);
    assert.equal(e.sets[0].reps, 8);
    assert.equal(e.review, undefined, 'answered, the entry is no longer flagged');
    await check.waitFor({state:'detached'});
  } finally { await page.context().close(); }
});

test('Undo on the assumption toast takes the line back into the field', async () => {
  const page = await openPage(server,client);
  try {
    const { field } = await openNote(page);
    await field.fill('Leg press 15x8');
    await page.getByRole('group',{name:/what do you mean/}).waitFor();
    await field.press('Enter');
    const toast = page.locator('.toast', {hasText:'Read as 15 kg × 8 reps'});
    await toast.waitFor();
    assert.equal((await logged(1)).length, 1);
    await shot(page,'note-assumed-toast',390);
    await toast.getByRole('button',{name:'Undo'}).click();
    await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Leg press 15x8');
    let rows = await logged();
    for (let i = 0; i < 50 && rows.length; i++) { await new Promise(r => setTimeout(r, 100)); rows = await logged(); }
    assert.equal(rows.length, 0, 'the row is gone');
    await toast.waitFor({state:'detached'});
    // A line with nothing assumed goes in without a toast.
    await field.fill('Leg press 3x8 50');
    await field.press('Enter');
    assert.equal((await logged(1)).length, 1);
    assert.equal(await page.locator('.toast-action').count(), 0);
  } finally { await page.context().close(); }
});

test('asap is asked once and remembered', async () => {
  const page = await openPage(server,client);
  try {
    const { field } = await openNote(page);
    await field.fill('3x15 lat machine 45 ultima asap');
    const ask = page.getByRole('group',{name:/at the end of a line/});
    await ask.waitFor();
    await expectClean(page,'note-dialect');
    await ask.getByRole('button',{name:'Last set to failure only'}).click();
    await ask.waitFor({state:'detached'});
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    const e = (await logged(1)).at(-1);
    assert.equal(e.sets.length, 3);
    assert.equal(e.sets[2].amrap, true);
    await field.fill('3x12 lat machine 40 ultima asap');
    await page.locator('.chip.green',{hasText:'Lat machine'}).waitFor();
    assert.equal(await page.getByRole('group',{name:/at the end of a line/}).count(), 0);
  } finally { await page.context().close(); }
});

test('Escape closes the sheet and focus returns to the button that opened it', async () => {
  const page = await openPage(server,client);
  try {
    const { opener, field } = await openNote(page);
    await field.fill('4x8 lat');
    await page.keyboard.press('Escape');
    await field.waitFor({state:'detached'});
    assert(await opener.evaluate(el => el === document.activeElement));
  } finally { await page.context().close(); }
});
