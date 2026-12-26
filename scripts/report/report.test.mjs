import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeBrowser, openPage } from '../../test/support/screens/viewer.mjs';

after(closeBrowser);

const ROOT = new URL('../..', import.meta.url).pathname;
const FIXTURE = 'scripts/report/fixtures/screens.mjs';
const work = mkdtempSync(join(tmpdir(), 'iacview-report-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

function run(name, { golden, variant, mode, report = true }) {
  const out = join(work, name);
  const args = report ? ['scripts/test.mjs', '--report', out, '--sha', 'abcdef0123456', FIXTURE] : ['--test', FIXTURE];
  const env = { ...process.env, IACVIEW_GOLDEN_DIR: golden, REPORT_FIXTURE_VARIANT: variant };
  delete env.IACVIEW_GOLDEN;
  delete env.IACVIEW_E2E_REPORT;
  delete env.NODE_TEST_CONTEXT;
  if (mode) env.IACVIEW_GOLDEN = mode;
  const res = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env });
  const output = res.stdout + res.stderr;
  const markdown = join(out, 'test-report.md');
  if (report) assert.ok(existsSync(markdown), `レポートが作られなかった:\n${output}`);
  return { status: res.status, output, html: join(out, 'index.html'), markdown: report ? readFileSync(markdown, 'utf8') : '' };
}

let golden;
let changed;
before(() => {
  golden = join(work, 'golden');
  const written = run('update', { golden, variant: 'steady', mode: 'update', report: false });
  assert.equal(written.status, 0, written.output);
  changed = run('changed', { golden, variant: 'changed', mode: 'compare' });
});

const ready = async (html) => {
  const opened = await openPage(html);
  await opened.page.waitForSelector('body[data-ready]');
  return opened;
};

test('golden を書くモードでは、撮った画面を golden のファイルにする', () => {
  assert.deepEqual(readdirSync(golden).sort(), ['records', 'steady.png', 'varied.png']);
  assert.deepEqual(readdirSync(join(golden, 'records')).sort(), ['steady-index.md', 'varied-index.md']);
});

test('golden と違う画面と golden の無い画面があるとテストが落ち、Markdown に違う画面とピクセル数を書く', () => {
  assert.notEqual(changed.status, 0);
  assert.match(changed.markdown, /✅ 成功 1 件　❌ 失敗 2 件/);
  assert.match(changed.markdown, /golden と違う画面が 2 枚ある（全 3 枚）/);
  assert.match(changed.markdown, /\| Lambda とキューを見る \| テーブルを消した処理フロー（`varied`） \| [\d,]+ ピクセル \|/);
  assert.match(changed.markdown, /\| Lambda とキューを見る \| 新しく撮る処理フロー（`added`） \| golden が無い \|/);
  assert.doesNotMatch(changed.markdown, /`steady`/);
  assert.match(changed.markdown, /varied: golden と [\d,]+ ピクセル違う/);
});

const navItems = (page) => page.locator('.nav [data-screen]').evaluateAll((els) => els.map((e) => e.dataset.screen));
const selectedScreen = (page) => page.locator('.pane').getAttribute('data-selected');

test('HTML: 左に画面の一覧、右に選んだ 1 枚を出す。最初は golden との違いと失敗だけで、すべてと検索で切り替える', async () => {
  const { page, errors, close } = await ready(changed.html);
  assert.equal(await page.getByRole('button', { name: '違いと失敗だけ' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await navItems(page), ['varied', 'added']);
  assert.equal(await selectedScreen(page), 'varied');
  assert.match(await page.locator('.chip').nth(1).innerText(), /golden と違う画面\s*2\s*\/ 3 枚/);
  await page.getByRole('button', { name: 'すべて' }).click();
  assert.deepEqual(await navItems(page), ['steady', 'varied', 'added']);
  await page.locator('.nav [data-screen="steady"]').click();
  assert.equal(await page.locator('.pane .pill').innerText(), 'golden と同じ');
  await page.getByRole('searchbox').fill('新しく');
  assert.deepEqual(await navItems(page), ['added']);
  assert.equal(await selectedScreen(page), 'added');
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: ↓ と ↑ で隣の画面に移り、選んだ画面は URL に残るので、その URL で開くと同じ画面を出す', async () => {
  const { page, errors, close } = await ready(changed.html);
  await page.keyboard.press('ArrowDown');
  assert.equal(await selectedScreen(page), 'added');
  assert.ok(await page.getByRole('button', { name: '↓ 次' }).isDisabled());
  await page.keyboard.press('k');
  assert.equal(await selectedScreen(page), 'varied');
  const url = page.url().split('#')[0];
  await page.goto('about:blank');
  await page.goto(`${url}#screen=steady`);
  await page.waitForSelector('body[data-ready]');
  assert.equal(await selectedScreen(page), 'steady');
  assert.equal(await page.getByRole('button', { name: 'すべて' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: golden と違う画面は golden と今回を並べ、差分では違うピクセルを数えて赤く描く', async () => {
  const { page, errors, close } = await ready(changed.html);
  assert.deepEqual(await page.locator('.stage figcaption').allInnerTexts(), ['golden', '今回']);
  const pill = await page.locator('.pane .pill').innerText();
  await page.getByRole('button', { name: '差分', exact: true }).click();
  await page.locator('.stage canvas').waitFor();
  const count = (await page.locator('.pane .hint').innerText()).match(/（([\d,]+) 個）/)[1];
  assert.equal(pill, `golden と ${count} ピクセル違う`);
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: 画像を押すと、その 1 枚だけを画面に収まる大きさのポップアップで出し、Esc・×・背景で閉じる', async () => {
  const { page, errors, close } = await ready(changed.html);
  const fitted = (dialog) =>
    dialog.locator('img, canvas').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const [w, h] = el.tagName === 'IMG' ? [el.naturalWidth, el.naturalHeight] : [el.width, el.height];
      const scale = Math.min(box.width / w, box.height / h);
      return { overflow: box.right > innerWidth || box.bottom > innerHeight, fillsSide: Math.abs(w * scale - box.width) < 1 || Math.abs(h * scale - box.height) < 1 };
    });
  await page.locator('.stage figure').nth(1).locator('.frame').click();
  const dialog = page.getByRole('dialog', { name: 'テーブルを消した処理フロー（今回）' });
  assert.equal(await dialog.locator('img').count(), 1);
  assert.deepEqual(await fitted(dialog), { overflow: false, fillsSide: true });
  await page.keyboard.press('ArrowDown');
  assert.equal(await selectedScreen(page), 'varied');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0);
  await page.getByRole('button', { name: '差分', exact: true }).click();
  await page.locator('.stage canvas').waitFor();
  await page.locator('.stage .frame').click();
  const diff = page.getByRole('dialog', { name: 'テーブルを消した処理フロー（差分）' });
  assert.equal(await diff.locator('canvas').count(), 1);
  await diff.getByRole('button', { name: '閉じる' }).click();
  assert.equal(await diff.count(), 0);
  await page.locator('.stage .frame').click();
  await page.mouse.click(5, 5);
  assert.equal(await diff.count(), 0);
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: 「この画面を開く」は、その画面の model と表示の状態でビューアを新しいタブに開く', async () => {
  const { page, errors, close } = await ready(changed.html);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: /この画面を開く/ }).click()]);
  await popup.locator('#cy canvas').first().waitFor();
  assert.equal(await popup.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('view')), 'flow');
  assert.ok(!(await popup.locator('#iacview-model').textContent()).includes('aws_dynamodb_table.events'));
  assert.deepEqual(errors, []);
  await close();
});

test('Markdown に、golden と違う記録と、違う行の数を書く', () => {
  assert.match(changed.markdown, /golden と違う記録が 1 件ある（全 2 件）/);
  assert.match(changed.markdown, /\| テーブルを消した索引（`varied-index`） \| 1 行 \|/);
});

test('HTML: 記録のタブに、golden と違う記録の変わった行を出し、全文は表のまま読める', async () => {
  const { page, errors, close } = await ready(changed.html);
  await page.getByRole('tab', { name: /記録（違い 1）/ }).click();
  assert.deepEqual(await page.locator('.nav [data-record]').evaluateAll((els) => els.map((e) => e.dataset.record)), ['varied-index']);
  const removed = await page.locator('.line-diff .removed').allInnerTexts();
  assert.deepEqual(removed.map((line) => line.match(/aws_\w+\.\w+/)?.[0]), ['aws_dynamodb_table.events']);
  assert.equal(await page.locator('.line-diff .added').count(), 0);
  await page.getByText('全文（今回）').click();
  assert.equal(await page.locator('.pane.record details[open] table th').innerText(), 'リソース');
  await page.getByRole('button', { name: 'すべて' }).click();
  await page.locator('.nav [data-record="steady-index"]').click();
  assert.equal(await page.locator('.pane .pill').innerText(), 'golden と同じ');
  assert.equal(new URLSearchParams(page.url().split('#')[1]).get('record'), 'steady-index');
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: テストのタブに、失敗したテストと理由を出す', async () => {
  const { page, errors, close } = await ready(changed.html);
  await page.getByRole('tab', { name: /テスト（失敗 2）/ }).click();
  const reasons = (await page.locator('.test-list .reason').allInnerTexts()).join('\n');
  assert.match(reasons, /varied: golden と [\d,]+ ピクセル違う/);
  assert.match(reasons, /varied-index: 記録が golden と違う/);
  assert.deepEqual(errors, []);
  await close();
});

test('golden と比べないモードでは、撮った画面をそのまま載せ、比べていないと書く', async () => {
  const unchecked = run('unchecked', { golden, variant: 'changed' });
  assert.equal(unchecked.status, 0, unchecked.output);
  assert.match(unchecked.markdown, /golden と比べていない（pnpm run golden か CI で比べる）。撮った画面は 3 枚。/);
  const { page, errors, close } = await ready(unchecked.html);
  assert.match(await page.locator('.notice').innerText(), /golden と比べていない/);
  assert.deepEqual(await navItems(page), ['steady', 'varied', 'added']);
  assert.deepEqual(errors, []);
  await close();
});

test('どのシナリオも撮らない golden が残っていると、テストが落ちる', () => {
  const extra = join(work, 'golden-extra');
  assert.equal(run('extra-update', { golden: extra, variant: 'changed', mode: 'update', report: false }).status, 0);
  const compared = run('extra-compare', { golden: extra, variant: 'steady', mode: 'compare' });
  assert.notEqual(compared.status, 0);
  assert.match(compared.markdown, /❌ どのシナリオも撮らない golden が無い/);
});
