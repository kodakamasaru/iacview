import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeBrowser, openPage } from '../test/support/viewer.mjs';

after(closeBrowser);

const ROOT = new URL('..', import.meta.url).pathname;
const FIXTURE = 'test/fixtures/report/screens.mjs';
const work = mkdtempSync(join(tmpdir(), 'infralens-report-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

function run(name, { golden, variant, mode, report = true }) {
  const out = join(work, name);
  const args = report ? ['scripts/test.mjs', '--report', out, '--sha', 'abcdef0123456', FIXTURE] : ['--test', FIXTURE];
  const env = { ...process.env, INFRALENS_GOLDEN_DIR: golden, REPORT_FIXTURE_VARIANT: variant };
  delete env.INFRALENS_GOLDEN;
  delete env.INFRALENS_E2E_REPORT;
  delete env.NODE_TEST_CONTEXT;
  if (mode) env.INFRALENS_GOLDEN = mode;
  const res = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env });
  return { status: res.status, output: res.stdout + res.stderr, html: join(out, 'index.html'), markdown: report ? readFileSync(join(out, 'test-report.md'), 'utf8') : '' };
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
  assert.deepEqual(readdirSync(golden).sort(), ['steady.png', 'varied.png']);
});

test('golden と違う画面と golden の無い画面があるとテストが落ち、Markdown に違う画面とピクセル数を書く', () => {
  assert.notEqual(changed.status, 0);
  assert.match(changed.markdown, /✅ 成功 1 件　❌ 失敗 1 件/);
  assert.match(changed.markdown, /golden と違う画面が 2 枚ある（全 3 枚）/);
  assert.match(changed.markdown, /\| Lambda とキューを見る \| テーブルを消した処理フロー（`varied`） \| [\d,]+ ピクセル \|/);
  assert.match(changed.markdown, /\| Lambda とキューを見る \| 新しく撮る処理フロー（`added`） \| golden が無い \|/);
  assert.doesNotMatch(changed.markdown, /`steady`/);
  assert.match(changed.markdown, /varied: golden と [\d,]+ ピクセル違う/);
});

test('HTML: 最初は golden との違いと失敗だけを出し、すべてに切り替えると同じ画面も出す', async () => {
  const { page, errors, close } = await ready(changed.html);
  const shown = () => page.locator('[data-screen]').evaluateAll((els) => els.map((e) => e.dataset.screen));
  assert.equal(await page.getByRole('button', { name: 'golden との違いと失敗だけ' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await shown(), ['varied', 'added']);
  assert.match(await page.locator('.tile').nth(1).innerText(), /golden と違う画面\n2\n\/ 3 枚/);
  await page.getByRole('button', { name: 'すべて' }).click();
  assert.deepEqual(await shown(), ['steady', 'varied', 'added']);
  assert.equal(await page.locator('[data-screen="steady"] .pill').innerText(), 'golden と同じ');
  await page.getByRole('searchbox').fill('新しく');
  assert.deepEqual(await shown(), ['added']);
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: golden と違う画面は golden と今回を並べ、差分では違うピクセルを数えて赤く描く', async () => {
  const { page, errors, close } = await ready(changed.html);
  const screen = page.locator('[data-screen="varied"]');
  assert.deepEqual(await screen.locator('figcaption').allInnerTexts(), ['golden', '今回']);
  const pill = await screen.locator('.pill').innerText();
  await screen.getByRole('button', { name: '差分', exact: true }).click();
  await screen.locator('canvas').waitFor();
  const count = (await screen.locator('.hint').innerText()).match(/（([\d,]+) 個）/)[1];
  assert.equal(pill, `golden と ${count} ピクセル違う`);
  assert.deepEqual(errors, []);
  await close();
});

test('HTML: 「この画面を開く」は、その画面の model と表示の状態でビューアを新しいタブに開く', async () => {
  const { page, errors, close } = await ready(changed.html);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-screen="varied"]').getByRole('button', { name: /この画面を開く/ }).click()]);
  await popup.locator('#cy canvas').first().waitFor();
  assert.equal(await popup.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('view')), 'flow');
  assert.ok(!(await popup.locator('#infralens-model').textContent()).includes('aws_dynamodb_table.events'));
  assert.deepEqual(errors, []);
  await close();
});

test('golden と比べないモードでは、撮った画面をそのまま載せ、比べていないと書く', async () => {
  const unchecked = run('unchecked', { golden, variant: 'changed' });
  assert.equal(unchecked.status, 0, unchecked.output);
  assert.match(unchecked.markdown, /golden と比べていない（npm run golden か CI で比べる）。撮った画面は 3 枚。/);
  const { page, errors, close } = await ready(unchecked.html);
  assert.match(await page.locator('.notice').innerText(), /golden と比べていない/);
  assert.equal(await page.locator('[data-screen]').count(), 3);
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
