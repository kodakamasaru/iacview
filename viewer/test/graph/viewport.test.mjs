import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { click, closeBrowser, clickNode, openViewer, press, renderedBoxes } from '../../../test/support/screens/viewer.mjs';
import { factsOfPath, modelOf } from '../../../test/support/inputs/input.mjs';

after(closeBrowser);

const PADDING = 84;
const fixture = (path) => {
  const url = new URL(`../../../${path}`, import.meta.url).pathname;
  return modelOf(factsOfPath(`${url}plan.json`, url));
};

const viewportOf = (page) =>
  page.evaluate(() => {
    const { cy } = window.__iacview;
    const panel = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-width'));
    return { zoom: cy.zoom(), width: cy.width(), height: cy.height(), panel, all: cy.elements().renderedBoundingBox({ includeOverlays: false, includeUnderlays: false }) };
  });

const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;

test('小さい図は、読める大きさ（等倍）より大きくしない', async () => {
  const { page, close } = await openViewer(fixture('iac/terraform/test/fixtures/tf-json/json/'), { hash: 'view=unified' });
  const { zoom, all, width, height } = await viewportOf(page);
  assert.equal(zoom, 1);
  assert.ok(all.w < width - PADDING * 2 && all.h < height - PADDING * 2);
  assert.ok(near((all.x1 + all.x2) / 2, width / 2) && near((all.y1 + all.y2) / 2, height / 2));
  await close();
});

test('大きい図は、余白を除いた見える範囲に縦横の厳しいほうでちょうど収め、詳細パネルが開いているときはパネルの左に収める', async () => {
  const { page, close } = await openViewer(fixture('clouds/gcp/test/fixtures/deep/'), { hash: 'view=unified' });
  await press(page, ']');
  await press(page, '0');
  const whole = await viewportOf(page);
  assert.ok(whole.zoom < 1);
  assert.ok(whole.all.x1 >= PADDING - 1 && whole.all.x2 <= whole.width - PADDING + 1 && whole.all.y1 >= PADDING - 1 && whole.all.y2 <= whole.height - PADDING + 1);
  assert.ok(near(whole.all.w, whole.width - PADDING * 2) || near(whole.all.h, whole.height - PADDING * 2));

  const id = (await page.evaluate(() => window.__iacview.cy.nodes().filter((n) => !n.isParent()).map((n) => n.id())))[0];
  await clickNode(page, id);
  await press(page, '0');
  const withPanel = await viewportOf(page);
  const visible = withPanel.width - withPanel.panel;
  assert.ok(withPanel.zoom < whole.zoom);
  assert.ok(withPanel.all.x2 <= visible - PADDING + 1);
  assert.ok(near((withPanel.all.x1 + withPanel.all.x2) / 2, visible / 2) && near((withPanel.all.y1 + withPanel.all.y2) / 2, withPanel.height / 2));
  const panel = await page.locator('#panel').boundingBox();
  const canvas = await page.locator('#cy').boundingBox();
  assert.ok(near(canvas.x + visible, panel.x, 1), 'パネルの左端が見える範囲の右端');
  await close();
});

test('拡大・縮小はキーとボタンで段階的に変え、決まった倍率の範囲で止める', async () => {
  const { page, close } = await openViewer(fixture('iac/terraform/test/fixtures/tf-json/json/'), { hash: 'view=unified' });
  await press(page, '+');
  assert.ok(near((await viewportOf(page)).zoom, 1.4, 0.001));
  await click(page, '#zoom-out');
  assert.ok(near((await viewportOf(page)).zoom, 1, 0.001));
  for (let i = 0; i < 8; i += 1) await press(page, '-');
  assert.equal((await viewportOf(page)).zoom, 0.1);
  for (let i = 0; i < 4; i += 1) await click(page, '#zoom-in');
  for (let i = 0; i < 6; i += 1) await press(page, '=');
  assert.equal((await viewportOf(page)).zoom, 2.5);
  await click(page, '#zoom-fit');
  assert.equal((await viewportOf(page)).zoom, 1);
  await close();
});

test('枠を開くとその枠に寄せ、畳むと倍率を変えずに、その枠を見える範囲の中央に持ってくる', async () => {
  const infra = new URL('../../../infra/', import.meta.url).pathname;
  const model = modelOf(factsOfPath(`${infra}plan.json`, infra));
  const frame = 'svc:region:ap-northeast-1:aws_s3_bucket';
  const { page, close } = await openViewer(model, { hash: 'view=unified', width: 2400, height: 1400 });
  const before = await viewportOf(page);
  await click(page, '.ov-toggle[aria-label="S3 2 個 を開く"]');
  const opened = await viewportOf(page);
  const box = (await renderedBoxes(page))[frame];
  assert.ok(opened.zoom > before.zoom && opened.zoom <= 1);
  assert.ok(near((box.x1 + box.x2) / 2, (opened.width - opened.panel) / 2) && near((box.y1 + box.y2) / 2, opened.height / 2));

  await click(page, '.ov-toggle[aria-label="S3 2 個 を畳む"]');
  const closed = await viewportOf(page);
  const folded = (await renderedBoxes(page))[frame];
  assert.equal(closed.zoom, opened.zoom);
  assert.ok(near((folded.x1 + folded.x2) / 2, (closed.width - closed.panel) / 2) && near((folded.y1 + folded.y2) / 2, closed.height / 2));
  await close();
});
