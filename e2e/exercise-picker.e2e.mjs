import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { startServer, api, openPage, goto, expectClean, closeBrowser } from './harness.mjs';

let server, client, lat;
const picture = frame => 'data:image/webp;base64,' + readFileSync(new URL('./fixtures/picker/' + frame + '.webp', import.meta.url)).toString('base64');
const date = new Date();
date.setDate(date.getDate() - 3);
before(async () => {
  server = await startServer();
  client = await api(server, { register:true });
  // Public domain, free-exercise-db, Full Range-Of-Motion Lat Pulldown.
  lat = await client.call('POST','/api/exercises',{name:'Lat machine',equipment:['Cable'],category:'back',img_url:picture('s'),gif_url:picture('e')});
  const leg = await client.call('POST','/api/exercises',{name:'Leg extension',equipment:['Machine'],category:'legs'});
  await client.call('PUT','/api/settings',{key:'favoriteExercises',value:[leg.id]});
  await client.call('PUT','/api/settings',{key:'weightUnit',value:'kg'});
  await client.call('PUT','/api/workout/' + date.toISOString().slice(0,10),{exercises:[{exercise_id:lat.id,exercise_name:lat.name,sets:Array.from({length:4},()=>({reps:6,weight:50,completed:true}))}]});
});
after(async () => { await closeBrowser(); await server?.stop(); });

async function screenshot(page, name, width) {
  if (!process.env.PICKER_SHOTS || width !== 390) return;
  mkdirSync(process.env.PICKER_SHOTS, {recursive:true});
  await page.screenshot({path:process.env.PICKER_SHOTS + '/' + name + '.png', scale:'css'});
}

for (const width of [390,360]) {
  test('browse, search and details at ' + width, async () => {
    const page = await openPage(server,client);
    try {
      await page.setViewportSize({width,height:844});
      await goto(page,'/');
      const open = page.getByRole('button',{name:'Add Exercise',exact:true}).first();
      await open.click();
      const search = page.getByPlaceholder('Search exercises...');
      await page.getByText(/4 × 6 @ 50 kg/).first().waitFor();
      assert.equal(await search.evaluate(el=>el === document.activeElement),false);
      await expectClean(page,'picker-browse-' + width);
      await screenshot(page,'browse',width);
      await search.fill('lát mach');
      const info = page.getByRole('button',{name:'Details for Lat machine'});
      assert.equal(await info.count(),1);
      await expectClean(page,'picker-search-' + width);
      await screenshot(page,'search',width);
      // The full row comes after the history: the history is still asked once.
      const histories = [];
      page.on('request', r => { if (r.url().includes('/api/workout/history/')) histories.push(r.url()); });
      let fullRow;
      const fullServed = new Promise(resolve => { fullRow = resolve; });
      await page.route(new RegExp('/api/exercises/' + lat.id + '(\\?|$)'), async route => {
        await new Promise(r => setTimeout(r, 400));
        await route.continue();
        fullRow();
      });
      await info.click();
      await page.locator('.tile.large img').first().waitFor();
      await fullServed;
      await page.waitForTimeout(300);
      assert.equal(histories.length, 1);
      await page.unroute(new RegExp('/api/exercises/' + lat.id + '(\\?|$)'));
      await expectClean(page,'picker-details-' + width);
      await screenshot(page,'details',width);
      await page.keyboard.press('Escape');
      await page.locator('.tile.large').waitFor({state:'detached'});
      assert(await info.evaluate(el => el === document.activeElement));
      await page.keyboard.press('Escape');
      await search.waitFor({state:'detached'});
      assert(await open.evaluate(el => el === document.activeElement));
    } finally { await page.context().close(); }
  });
}
