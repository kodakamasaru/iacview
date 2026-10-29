import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeCurves, curvePoints } from './edgeRouting.js';

// ノード = アイコン（中心から ±26）+ 下にキャプション（幅 176・高さ 60）の四角
const box = (p) => ({ x1: p.x - 88, y1: p.y - 26, x2: p.x + 88, y2: p.y + 86 });
const inBox = (b, p) => p.x > b.x1 && p.x < b.x2 && p.y > b.y1 && p.y < b.y2;

test('ほかのノード（アイコンとキャプション）の上を通る線だけ曲げる', () => {
  // b のアイコンは線より上（y = -40）にあるが、下に伸びるキャプション（y = -66〜46）に線がかかる
  const centers = { a: { x: 0, y: 0 }, b: { x: 300, y: -40 }, c: { x: 600, y: 0 }, d: { x: 0, y: 400 } };
  const boxes = Object.fromEntries(Object.entries(centers).map(([id, p]) => [id, box(p)]));
  const edges = [
    { id: 'a-c', source: 'a', target: 'c' },
    { id: 'a-d', source: 'a', target: 'd' },
  ];
  const curves = edgeCurves(centers, boxes, edges);
  // a → c はアイコンの中心からは外れているが、b のキャプションの上を通るので曲げる
  assert.ok(Math.abs(curves['a-c'] ?? 0) > 0);
  assert.equal(curves['a-d'] ?? 0, 0);
  assert.ok(curvePoints(centers.a, centers.c, curves['a-c']).every((p) => !inBox(boxes.b, p)));
});

test('同じ両端の線が重なるときは、別々の曲がり方にする', () => {
  const centers = { a: { x: 0, y: 0 }, c: { x: 400, y: 0 } };
  const boxes = Object.fromEntries(Object.entries(centers).map(([id, p]) => [id, box(p)]));
  const edges = [
    { id: 'net', source: 'a', target: 'c' },
    { id: 'data', source: 'a', target: 'c' },
  ];
  const curves = edgeCurves(centers, boxes, edges);
  assert.notEqual(curves.net ?? 0, curves.data ?? 0);
});

test('線が多くても速い（150 本・120 ノードで 300ms 以内）', () => {
  const centers = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`n${i}`, { x: (i % 12) * 200, y: Math.floor(i / 12) * 160 }]));
  const boxes = Object.fromEntries(Object.entries(centers).map(([id, p]) => [id, box(p)]));
  const edges = Array.from({ length: 150 }, (_, i) => ({ id: `e${i}`, source: `n${(i * 7) % 120}`, target: `n${(i * 13 + 5) % 120}` }));
  // ほかのテストファイルと並列に走って CPU を取られることがあるので、3回のうち一番速いもので測る
  const fastest = Math.min(
    ...Array.from({ length: 3 }, () => {
      const t0 = performance.now();
      edgeCurves(centers, boxes, edges);
      return performance.now() - t0;
    }),
  );
  assert.ok(fastest < 300, `${Math.round(fastest)}ms`);
});
