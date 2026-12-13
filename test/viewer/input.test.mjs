import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { click, closeBrowser, hashOf, openViewer, press, renderedBoxes } from '../support/viewer.mjs';
import { factsOfPath, modelOf } from '../support/input.mjs';

after(closeBrowser);

const fixture = (path) => new URL(`../fixtures/${path}`, import.meta.url).pathname;
const model = modelOf(factsOfPath(fixture('azure/plan.json')));

const BROKEN_HASHES = [
  'view=index&filter=%7Bbroken',
  'view=index&filter=%5B1%5D',
  'view=index&filter=%7B%22kind%22%3A%22x%22%7D',
  'view=index&filter=null',
  'view=unified&node=no-such-node',
  'view=unified&resource=no.such',
  'view=unified&layers=nope',
  'view=permission&mode=nope&axis=nope&item=no-such-item',
  'view=nope',
];

for (const hash of BROKEN_HASHES) {
  test(`壊れた URL でも画面が出る: ${hash}`, async () => {
    const viewer = await openViewer(model, { hash });
    assert.deepEqual(viewer.errors, []);
    assert.ok(await viewer.page.evaluate(() => document.getElementById('panel').childElementCount > 0));
    await viewer.close();
  });
}

test('畳まれた枠の中のノードを URL で開くと、そのノードが見える', async () => {
  const [frame] = model.views.unified.serviceFrames;
  const inside = Object.keys(model.views.unified.parents).find((id) => model.views.unified.parents[id] === frame);
  const viewer = await openViewer(model, { hash: `view=unified&node=${encodeURIComponent(inside)}` });
  assert.ok(Object.keys(await renderedBoxes(viewer.page)).includes(inside));
  assert.equal((await hashOf(viewer.page)).node, inside);
  await viewer.close();
});

const searchOptions = (page) => page.evaluate(() => [...document.querySelectorAll('#search-list option')].map((o) => o.value));

async function searched(page, value) {
  await page.locator('#search').fill(value);
  await press(page, 'Enter');
  return (await hashOf(page)).node;
}

test('検索の候補は、同じ名前でもそれぞれ別のノードに飛ぶ', async () => {
  const services = modelOf(factsOfPath(fixture('services/plan.json')));
  const viewer = await openViewer(services, { hash: 'view=flow' });
  const options = await searchOptions(viewer.page);
  const reached = [];
  for (const option of options) reached.push(await searched(viewer.page, option));
  assert.ok(options.length > 10);
  assert.equal(new Set(reached).size, options.length);
  await viewer.close();
});

test('処理フローの範囲表示の間は、範囲の中のノードだけを検索の候補にする', async () => {
  const services = modelOf(factsOfPath(fixture('services/plan.json')));
  const viewer = await openViewer(services, { hash: 'view=flow' });
  const all = await searchOptions(viewer.page);
  await searched(viewer.page, all[0]);
  await click(viewer.page, '.range-toggle');
  const ranged = await searchOptions(viewer.page);
  const drawn = Object.keys(await renderedBoxes(viewer.page));
  assert.ok(ranged.length < all.length);
  for (const option of ranged) assert.ok(drawn.includes(await searched(viewer.page, option)), option);
  await viewer.close();
});

test('Ctrl・⌘・Alt を押しながらのキーは、ブラウザの操作に任せて画面を変えない', async () => {
  const viewer = await openViewer(model, { hash: 'view=unified' });
  for (const key of ['Control+1', 'Meta+3', 'Alt+5', 'Control+0', 'Meta+Minus', 'Control+d']) {
    await press(viewer.page, key);
    assert.equal((await hashOf(viewer.page)).view, 'unified', key);
  }
  const zoom = await viewer.page.evaluate(() => window.__infralens.cy.zoom());
  await press(viewer.page, 'Control+Equal');
  assert.equal(await viewer.page.evaluate(() => window.__infralens.cy.zoom()), zoom);
  assert.deepEqual(viewer.errors, []);
  await viewer.close();
});
