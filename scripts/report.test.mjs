import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildViewer, closeBrowser, openPage, workerPlan } from '../test/support/viewer.mjs';
import { factsOf, modelOf } from '../test/support/input.mjs';

after(closeBrowser);

const BUILDER = new URL('./report.mjs', import.meta.url).pathname;
const work = mkdtempSync(join(tmpdir(), 'infralens-report-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

let pngs;
async function squares() {
  if (pngs) return pngs;
  const { page, close } = await openPage(join(work, 'blank.html'));
  pngs = await page.evaluate(() =>
    [
      ['#4b45d6', 10],
      ['#d64545', 10],
      ['#4b45d6', 14],
    ].map(([color, x]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 40;
      canvas.height = 30;
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, 40, 30);
      g.fillStyle = color;
      g.fillRect(x, 5, 20, 20);
      return canvas.toDataURL('image/png').split(',')[1];
    }),
  );
  await close();
  return pngs;
}
writeFileSync(join(work, 'blank.html'), '<!DOCTYPE html><title>blank</title>');

const node = (id) => ({ id, name: `Queue ${id}` });
const edge = (a, b) => ({ id: `${a} -> ${b}`, name: `${a} → ${b}` });

function dataDir(name, { results, stacks }) {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ results }));
  writeFileSync(join(dir, 'e2e.json'), JSON.stringify({ stacks }));
  return dir;
}

function build(name, data, extra = []) {
  buildViewer();
  const out = join(work, `${name}-out`);
  const res = spawnSync(process.execPath, [BUILDER, '--data', dataDir(name, data), '--out', out, '--sha', `${name}0000000`, ...extra], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return { html: join(out, 'index.html'), markdown: readFileSync(join(out, 'test-report.md'), 'utf8'), stderr: res.stderr };
}

async function fixtures() {
  const [blue, red] = await squares();
  const model = modelOf(factsOf(workerPlan()));
  const view = (label, png, nodes, edges) => ({ label, png, width: 40, nodes, edges });
  const checks = [{ view: 'network', spec: 'a -> b', ok: true }];
  const base = {
    results: [
      { file: 'a.test.mjs', name: '残る', status: 'pass' },
      { file: 'a.test.mjs', name: '直る', status: 'fail', error: '前は落ちた' },
      { file: 'a.test.mjs', name: '壊れる', status: 'pass' },
      { file: 'b.test.mjs', name: '消える', status: 'pass' },
    ],
    stacks: [
      { name: 'same/stack', views: [view('NW', blue, [node('a')], [])], checks, model },
      { name: 'changed/stack', views: [view('NW', blue, [node('a'), node('gone')], [edge('a', 'gone')]), view('処理フロー', blue, [node('a')], [])], checks, model },
    ],
  };
  const head = {
    results: [
      { file: 'a.test.mjs', name: '残る', status: 'pass' },
      { file: 'a.test.mjs', name: '直る', status: 'pass' },
      { file: 'a.test.mjs', name: '壊れる', status: 'fail', error: '実際: 1 期待: 2' },
      { file: 'c.test.mjs', name: '増える', status: 'pass' },
    ],
    stacks: [
      { name: 'same/stack', views: [view('NW', blue, [node('a')], [])], checks, model },
      { name: 'changed/stack', views: [view('NW', red, [node('a'), node('new')], [edge('a', 'new')]), view('処理フロー', blue, [node('a')], [])], checks, model },
    ],
  };
  return { base, head };
}

const ready = (page) => page.waitForSelector('body[data-ready]');

test('前のレポートと比べ、Markdown にテストの増減・成否の変化と、見た目が変わった図のノードと線の増減を書く', async () => {
  const { base, head } = await fixtures();
  const before = build('base', base);
  const { markdown } = build('head', head, ['--baseline', before.html, '--base-sha', 'base0000000']);
  assert.match(markdown, /成功 3 件　❌ 失敗 1 件　⏭ skip 0 件/);
  assert.match(markdown, /main（base000）と比べた変化/);
  assert.match(markdown, /新しく失敗 1 件<\/summary>\n\n- `a\.test\.mjs` 壊れる/);
  assert.match(markdown, /直った 1 件<\/summary>\n\n- `a\.test\.mjs` 直る/);
  assert.match(markdown, /追加 1 件<\/summary>\n\n- `c\.test\.mjs` 増える/);
  assert.match(markdown, /削除 1 件<\/summary>\n\n- `b\.test\.mjs` 消える/);
  assert.match(markdown, /\| changed\/stack \| NW \| \+1 −1 \| \+1 −1 \|/);
  assert.doesNotMatch(markdown, /same\/stack \|/);
  assert.match(markdown, /### 確かめていること（ファイルごと）/);
});

test('HTML: 最初は変化と失敗だけを出し、変化の無い実例は隠す。すべてに切り替えると出す', async () => {
  const { base, head } = await fixtures();
  const before = build('base2', base);
  const { html } = build('head2', head, ['--baseline', before.html]);
  const { page, errors, close } = await openPage(html);
  await ready(page);
  const names = () => page.locator('.stack-name').allInnerTexts();
  assert.deepEqual(await names(), ['changed/stack']);
  assert.match(await page.locator('.tiles').innerText(), /見た目が変わった図\n1\n\/ 3 枚/);
  assert.deepEqual(await page.locator('.test-group > h3 .pill').allInnerTexts(), ['新しく失敗', '直った', '追加', '削除']);
  await page.getByRole('button', { name: 'すべて', exact: true }).click();
  assert.deepEqual(await names(), ['same/stack', 'changed/stack']);
  await page.getByPlaceholder('実例・テスト名・ファイルで絞り込む').fill('same');
  assert.deepEqual(await names(), ['same/stack']);
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: 変わった図は前後を同じ縮尺で並べ、差分では変わったピクセルを数えて赤く描き、ノードと線の増減を出す', async () => {
  const { base, head } = await fixtures();
  const before = build('base3', base);
  const { html } = build('head3', head, ['--baseline', before.html]);
  const { page, errors, close } = await openPage(html);
  await ready(page);
  const card = page.locator('.stack', { hasText: 'changed/stack' });
  assert.deepEqual(await card.locator('.pair figcaption').allInnerTexts(), ['変更前', '変更後']);
  assert.deepEqual(await card.locator('.changes li').allInnerTexts(), ['+\nノード\nQueue new', '−\nノード\nQueue gone', '+\n線\na → new', '−\n線\na → gone']);
  await card.getByRole('button', { name: '差分', exact: true }).click();
  await card.locator('canvas').waitFor();
  assert.match(await card.locator('.shot-bar .hint').innerText(), /変わったピクセル（400 個）/);
  const redAt = await card.locator('canvas').evaluate((canvas) => [...canvas.getContext('2d').getImageData(20, 15, 1, 1).data]);
  assert.ok(redAt[0] > 200 && redAt[1] < 100, String(redAt));
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: 図を開くと、その実例の model を描いたビューアを新しいタブで開く', async () => {
  const { head } = await fixtures();
  const { html } = build('alone', head);
  const { page, close } = await openPage(html);
  await ready(page);
  await page.getByRole('button', { name: 'すべて', exact: true }).click();
  const [viewer] = await Promise.all([page.waitForEvent('popup'), page.locator('.stack', { hasText: 'changed/stack' }).getByRole('button', { name: /図を開く/ }).click()]);
  await viewer.waitForFunction(() => document.querySelector('#cy canvas'));
  assert.ok(await viewer.evaluate(() => JSON.parse(document.getElementById('infralens-model').textContent).nodes.some((n) => n.id === 'aws_lambda_function.worker')));
  await close();
});

test('前のレポートが無いか古い形なら、変化は出さずにそう書き、失敗があれば失敗だけに絞って開く', async () => {
  const { head } = await fixtures();
  const old = join(work, 'old.html');
  writeFileSync(old, '<!DOCTYPE html><title>old</title>');
  const { html, markdown, stderr } = build('old', head, ['--baseline', old]);
  assert.match(stderr, /古い形のレポート/);
  assert.match(markdown, /比べる前のレポートが無いので、変化は出していない。/);
  assert.doesNotMatch(markdown, /変わったテスト/);
  const { page, close } = await openPage(html);
  await ready(page);
  assert.match(await page.locator('.notice').first().innerText(), /比べる前のレポートが無い/);
  assert.equal(await page.getByRole('button', { name: '失敗だけ' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.locator('.test-group > h3 .pill').allInnerTexts(), ['失敗']);
  assert.ok(Buffer.byteLength(readFileSync(html)) < 3 * 1024 * 1024);
  await close();
});

test('切り抜きの位置がずれただけの図は、図の座標で前後を重ねて見えるピクセルを比べ、変化に数えない', async () => {
  const [blue, , shifted] = await squares();
  const model = modelOf(factsOf(workerPlan()));
  const stack = (png, x) => ({ name: 'moved/stack', views: [{ label: 'NW', png, width: 40, at: { x, y: 0, zoom: 1 }, nodes: [node('a')], edges: [] }], checks: [], model });
  const results = [{ file: 'a.test.mjs', name: '通る', status: 'pass' }];
  const before = build('moved-base', { results, stacks: [stack(blue, 0)] });
  const { html, markdown } = build('moved-head', { results, stacks: [stack(shifted, -4)] }, ['--baseline', before.html]);
  assert.match(markdown, /### 見た目が変わった図\n\n見た目の変わった図は無い。/);
  const { page, errors, close } = await openPage(html);
  await ready(page);
  const card = page.locator('.stack', { hasText: 'moved/stack' });
  assert.equal(await page.getByRole('button', { name: 'すべて' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '変化と失敗だけ' }).click();
  assert.equal(await card.isVisible(), false);
  await page.getByRole('button', { name: 'すべて' }).click();
  assert.equal(await card.locator('.pill').first().innerText(), '変化なし');
  assert.equal(await card.getByRole('button', { name: '差分', exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  await close();
});
