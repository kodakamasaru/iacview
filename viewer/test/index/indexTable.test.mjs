import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { click, closeBrowser, hashOf, openViewer, press, settled, texts } from '../../../test/support/screens/viewer.mjs';
import { factsOfPath, modelOf } from '../../../test/support/inputs/input.mjs';

after(closeBrowser);

const INFRA = new URL('../../../infra/', import.meta.url).pathname;
let model;

before(() => {
  model = modelOf(factsOfPath(`${INFRA}plan.json`, INFRA));
});

const names = (page) => texts(page, '#index-table .index-name');
const count = (page) => page.locator('#index-count').evaluate((el) => el.firstChild.textContent);
const facet = (page, heading) => page.locator('#index-facets .facet').filter({ has: page.locator('h2', { hasText: heading }) });
const values = async (page, heading) => Object.fromEntries((await facet(page, heading).locator('.facet-value').allInnerTexts()).map((t) => t.split('\n')));
const check = async (page, heading, label) => {
  await facet(page, heading).locator('.facet-value', { has: page.locator('.facet-label', { hasText: new RegExp(`^${label}$`) }) }).locator('input').click();
  await settled(page);
};

test('索引: 値が 1 つの軸は出さず、値の無いリソースと分けられる軸は 1 つの値でも出す。多い値は畳み、ほか N 件で開く', async () => {
  const { page, close } = await openViewer(model, { hash: 'view=index' });
  const headings = await texts(page, '#index-facets h2');
  assert.ok(!headings.includes('リージョン') && !headings.includes('アカウント'));
  assert.deepEqual(await values(page, '問題'), { 警告: '2' });
  assert.equal(await count(page), `17 / ${model.views.index.nodes.length} 件`);
  const more = facet(page, '種類').locator('.facet-more');
  assert.equal(await more.innerText(), 'ほか 7 件');
  assert.equal(await facet(page, '種類').locator('.facet-value').count(), 6);
  await more.click();
  await settled(page);
  assert.equal(await facet(page, '種類').locator('.facet-value').count(), 13);
  await close();
});

test('軸の中は「または」、軸どうしは「かつ」で絞り、各値の件数はほかの軸で絞った数にする。絞り込みは URL に残し、解除で戻す', async () => {
  const { page, close } = await openViewer(model, { hash: 'view=index' });
  await check(page, '種類', 'S3');
  await check(page, '種類', 'SQS');
  assert.deepEqual((await names(page)).sort(), ['thumbnails', 'uploaded', 'uploaded-dlq', 'uploads']);
  await check(page, '機能', 'データ');
  assert.deepEqual((await names(page)).sort(), ['thumbnails', 'uploads']);
  const kinds = await values(page, '種類');
  assert.deepEqual([kinds.S3, kinds.SQS, kinds.DynamoDB], ['2', '0', '1']);
  assert.equal((await values(page, '機能')).データ, '2');
  assert.deepEqual(JSON.parse((await hashOf(page)).filter), { kind: ['S3', 'SQS'], section: ['データ'] });
  await check(page, '種類', 'S3');
  assert.equal(await page.locator('#index-table .index-empty').innerText(), '該当なし');
  await click(page, '#index-count .index-clear');
  assert.equal(await count(page), '17 / 17 件');
  assert.equal((await hashOf(page)).filter, undefined);
  await close();
});

test('検索は大文字小文字を区別せず、すべての語を含むものに絞る。絞り込みの値も検索の対象', async () => {
  const { page, close } = await openViewer(model, { hash: 'view=index' });
  await press(page, '/');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'index-query');
  await page.keyboard.type('UPLOAD');
  await settled(page);
  assert.deepEqual((await names(page)).sort(), ['uploaded', 'uploaded-dlq', 'uploads']);
  assert.equal((await hashOf(page)).q, 'UPLOAD');
  await page.locator('#index-query').fill('vpc 内部');
  await settled(page);
  assert.deepEqual(await names(page), ['db']);
  await close();
});

test('表は名前と置き場所で並べ替え、種類に戻すと導出した順になる。行を押すとそのリソースを選ぶ', async () => {
  const { page, close } = await openViewer(model, { hash: 'view=index' });
  const derived = await names(page);
  await click(page, '#index-table th:nth-child(2) button');
  const byName = await names(page);
  assert.deepEqual(byName, derived.toSorted((a, b) => a.localeCompare(b)));
  assert.equal(await page.locator('#index-table th:nth-child(2)').getAttribute('aria-sort'), 'ascending');
  await click(page, '#index-table th:nth-child(3) button');
  const places = await texts(page, '#index-table .index-place');
  assert.deepEqual(places, places.toSorted((a, b) => a.localeCompare(b)));
  await click(page, '#index-table th:nth-child(1) button');
  assert.deepEqual(await names(page), derived);

  await page.locator('#index-table tr').filter({ has: page.locator('.index-name', { hasText: /^photos$/ }) }).click();
  await settled(page);
  assert.equal((await hashOf(page)).node, 'aws_dynamodb_table.photos');
  assert.equal(await page.locator('#index-table tr[aria-selected="true"] .index-name').innerText(), 'photos');
  assert.equal(await page.locator('#panel .title').innerText(), 'photos');
  const row = await page.locator('#index-table tr[aria-selected="true"]').boundingBox();
  const panel = await page.locator('#panel').boundingBox();
  assert.ok(row.x + row.width <= panel.x + 1, '選んだ行はパネルに隠れない');
  await close();
});
