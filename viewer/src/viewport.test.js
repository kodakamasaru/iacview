import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitViewport, centerViewport, viewportToRestore } from './viewport.js';

const VIEW = Object.freeze({ width: 1440, height: 800, padding: 40, minZoom: 0.1, maxZoom: 1 });

test('小さい枠を開いても、読める大きさ（maxZoom）より大きくしない', () => {
  const { zoom } = fitViewport({ x1: 0, y1: 0, x2: 200, y2: 100 }, VIEW);
  assert.equal(zoom, 1);
});

test('大きい図は、余白を除いた見える範囲にちょうど収まる倍率にする（縦横の厳しいほう）', () => {
  const { zoom } = fitViewport({ x1: 0, y1: 0, x2: 4000, y2: 1000 }, VIEW);
  assert.equal(zoom, (1440 - 80) / 4000);
});

test('右に詳細パネルが開いているときは、パネルに隠れない左側に収めて、その中央に置く', () => {
  const bb = { x1: 0, y1: 0, x2: 2000, y2: 400 };
  const { zoom, pan } = fitViewport(bb, { ...VIEW, occludedRight: 400 });
  const visibleWidth = 1440 - 400;
  assert.equal(zoom, (visibleWidth - 80) / 2000);
  // 図の中心が、見える範囲の中心に来る
  assert.equal(pan.x + 1000 * zoom, visibleWidth / 2);
  assert.equal(pan.y + 200 * zoom, 800 / 2);
});

test('収めるには小さすぎる倍率になるときは minZoom で止める', () => {
  const { zoom } = fitViewport({ x1: 0, y1: 0, x2: 1e6, y2: 10 }, VIEW);
  assert.equal(zoom, 0.1);
});

test('畳んだあとは倍率を変えずに、その位置を見える範囲の中央に持ってくる', () => {
  const pan = centerViewport({ x: 500, y: 300 }, 0.5, { ...VIEW, occludedRight: 400 });
  assert.deepEqual(pan, { x: (1440 - 400) / 2 - 250, y: 400 - 150 });
});

const SAVED = Object.freeze({ zoom: 0.5, pan: { x: 10, y: 20 } });

test('同じ視点で範囲を解除したときは、範囲を出す前の倍率と位置に戻す', () => {
  assert.equal(viewportToRestore({ rangeEnded: true, viewChanged: false, saved: SAVED }), SAVED);
});

test('範囲のまま別の視点へ移ったときは、前の視点の倍率と位置を持ち込まない', () => {
  assert.equal(viewportToRestore({ rangeEnded: true, viewChanged: true, saved: SAVED }), null);
});

test('範囲を解除していないときは戻さない', () => {
  assert.equal(viewportToRestore({ rangeEnded: false, viewChanged: false, saved: SAVED }), null);
});
