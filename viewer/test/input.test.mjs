import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { click, closeBrowser, hashOf, openViewer, press, renderedBoxes, settled, tapNode } from '../../test/support/screens/viewer.mjs';
import { factsOfPath, modelOf } from '../../test/support/inputs/input.mjs';

after(closeBrowser);

const fixture = (path) => new URL(`../../${path}`, import.meta.url).pathname;
const model = modelOf(factsOfPath(fixture('clouds/azure/test/fixtures/plan.json')));

function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const KEYS = ['view', 'node', 'resource', 'layers', 'mode', 'axis', 'item', 'filter', 'q', 'diff', 'zzz'];
const VIEW_NAMES = Object.keys(model.views);
const NODE_IDS = model.nodes.map((n) => n.id);

function randomHash(next) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const junk = () => pick(['', 'nope', '%', '{', '[1]', 'null', '{"kind":"x"}', '{"kind":["x"]}', '{"a":[1,{}]}', 'a,b,,c', 'あいう', 'x'.repeat(500), '__proto__', 'constructor']);
  const valueOf = (key) => {
    const valid = { view: VIEW_NAMES, node: NODE_IDS, resource: NODE_IDS, layers: ['network,data', 'permission', ''], mode: ['table', 'graph'], axis: ['source', 'target', 'role'], item: NODE_IDS, filter: ['{}'], q: ['a'], diff: ['0', '1'] }[key] ?? [];
    return valid.length && next() < 0.5 ? pick(valid) : junk();
  };
  return KEYS.filter(() => next() < 0.4)
    .map((key) => `${key}=${encodeURIComponent(valueOf(key))}`)
    .join('&');
}

const panelShown = (page) => page.evaluate(() => document.getElementById('panel').childElementCount > 0 || document.body.dataset.view === 'index');
const currentHash = (page) => page.evaluate(() => location.hash.slice(1));

for (const seed of Array.from({ length: 24 }, (_, i) => i + 1)) {
  const hash = randomHash(random(seed));
  test(`どんな URL でも画面が出て、書き直した URL を開き直すと同じになる: 種 ${seed}`, async () => {
    const first = await openViewer(model, { hash });
    assert.deepEqual(first.errors, [], hash);
    assert.ok(await panelShown(first.page), hash);
    const written = await currentHash(first.page);
    await first.close();
    const again = await openViewer(model, { hash: written });
    assert.deepEqual(again.errors, [], written);
    assert.equal(await currentHash(again.page), written);
    await again.close();
  });
}

test('開いたあとで URL を書き換えても、壊れた値で落ちない', async () => {
  const viewer = await openViewer(model, { hash: 'view=unified' });
  const next = random(1000);
  for (let i = 0; i < 30; i += 1) {
    const hash = randomHash(next);
    await viewer.page.evaluate((h) => {
      location.hash = h;
    }, hash);
    await settled(viewer.page);
    assert.deepEqual(viewer.errors, [], hash);
  }
  await viewer.close();
});

const OPERATIONS = ['1', '2', '3', '4', '5', 'd', '[', ']', 'Shift+Digit1', 'Shift+Digit2', 'Shift+Digit3', 'Escape', '+', '-', '0'];

test('ランダムな操作のあとでも、URL を開き直すと同じ状態になる', async () => {
  const viewer = await openViewer(model, { hash: 'view=unified' });
  const next = random(2000);
  for (let round = 0; round < 6; round += 1) {
    for (let i = 0; i < 5; i += 1) await press(viewer.page, OPERATIONS[Math.floor(next() * OPERATIONS.length)]);
    const nodes = await viewer.page.evaluate(() => window.__iacview.cy.nodes().map((n) => n.id()));
    if (nodes.length) await tapNode(viewer.page, nodes[Math.floor(next() * nodes.length)]);
    await settled(viewer.page);
    const written = await currentHash(viewer.page);
    const again = await openViewer(model, { hash: written });
    assert.equal(await currentHash(again.page), written);
    assert.deepEqual(again.errors, [], written);
    await again.close();
  }
  assert.deepEqual(viewer.errors, []);
  await viewer.close();
});

test('どのノードも、URL で開くと図に見える', async () => {
  for (const view of ['unified', 'flow', 'deploy']) {
    const { nodes, parents } = model.views[view];
    const groups = new Set(Object.values(parents));
    for (const id of nodes.filter((n) => !groups.has(n))) {
      const viewer = await openViewer(model, { hash: `view=${view}&node=${encodeURIComponent(id)}` });
      assert.ok(Object.keys(await renderedBoxes(viewer.page)).includes(id), `${view} ${id}`);
      await viewer.close();
    }
  }
});

const searchOptions = (page) => page.evaluate(() => [...document.querySelectorAll('#search-list option')].map((o) => o.value));

async function searched(page, value) {
  await page.locator('#search').fill(value);
  await press(page, 'Enter');
  return (await hashOf(page)).node;
}

test('検索の候補は、同じ名前でもそれぞれ別のノードに飛ぶ', async () => {
  const services = modelOf(factsOfPath(fixture('clouds/aws/test/fixtures/services/plan.json')));
  const viewer = await openViewer(services, { hash: 'view=flow' });
  const options = await searchOptions(viewer.page);
  const reached = [];
  for (const option of options) reached.push(await searched(viewer.page, option));
  assert.ok(options.length > 10);
  assert.equal(new Set(reached).size, options.length);
  await viewer.close();
});

test('処理フローの範囲表示の間は、範囲の中のノードだけを検索の候補にする', async () => {
  const services = modelOf(factsOfPath(fixture('clouds/aws/test/fixtures/services/plan.json')));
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
  const zoom = await viewer.page.evaluate(() => window.__iacview.cy.zoom());
  await press(viewer.page, 'Control+Equal');
  assert.equal(await viewer.page.evaluate(() => window.__iacview.cy.zoom()), zoom);
  assert.deepEqual(viewer.errors, []);
  await viewer.close();
});
