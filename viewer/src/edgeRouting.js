// 線の曲げ方（DOM に依存しない純粋関数）。配置が格子にそろっていると、線がほかのノードの上を通ったり、
// 同じ直線上に重なったりして気づけないので、そういう線だけを自動で曲げる。
//   1. まっすぐ → 右に小 → 左に小 → 右に中 … の順に試す
//   2. ほかのノード（アイコンとキャプション）にも、先に引いた線にも当たらない最初の曲げ方を使う
//      （無ければ当たりが一番少ないもの）
// 曲げ方は Cytoscape の unbundled-bezier（制御点 1 つ、重み 0.5）の control-point-distances と同じ意味の値。

const STEP = 40;
const MAX_STEPS = 4;
const CANDIDATES = [0, ...Array.from({ length: MAX_STEPS }, (_, i) => [(i + 1) * STEP, -(i + 1) * STEP]).flat()];
const SAMPLES = 24;
// 線同士が「重なっている」とみなす近さ（px）と、その割合
const OVERLAP_PX = 8;
const OVERLAP_RATIO = 0.3;
// ノードとの当たりは、端点の近く（アイコンから出ていく部分）を除いて数える
const SKIP_ENDS = 2;

/**
 * 曲げた線の上の点。制御点 = 中点から、線に垂直な向き（source → target の左手側を正）に d ずらした点
 * @returns {{ x: number, y: number }[]}
 */
export function curvePoints(a, b, d) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  const c = { x: (a.x + b.x) / 2 + nx * d, y: (a.y + b.y) / 2 + ny * d };
  return Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const t = i / SAMPLES;
    const u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
  });
}

function bounds(points) {
  return points.reduce((b, p) => ({ x1: Math.min(b.x1, p.x), y1: Math.min(b.y1, p.y), x2: Math.max(b.x2, p.x), y2: Math.max(b.y2, p.y) }), { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });
}

const intersects = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
const inside = (b, p) => p.x > b.x1 && p.x < b.x2 && p.y > b.y1 && p.y < b.y2;

function nodeHits(points, obstacles) {
  const inner = points.slice(SKIP_ENDS, -SKIP_ENDS);
  const bb = bounds(inner);
  return obstacles.filter((o) => intersects(bb, o) && inner.some((p) => inside(o, p))).length;
}

const OVERLAP_PX2 = OVERLAP_PX * OVERLAP_PX;

/**
 * 引いた線の点を、OVERLAP_PX の格子に登録しておき、近くの格子だけを見る。
 * 線が多いと何万回も呼ばれるので、この索引の中だけは配列に push して作る（毎回コピーすると線の数の2乗で遅くなる）
 */
function createPointIndex() {
  const cells = new Map();
  const keyOf = (cx, cy) => `${cx},${cy}`;
  return {
    add(points, edgeIndex) {
      points.forEach((p) => {
        const k = keyOf(Math.floor(p.x / OVERLAP_PX), Math.floor(p.y / OVERLAP_PX));
        const cell = cells.get(k);
        if (cell) cell.push({ p, edgeIndex });
        else cells.set(k, [{ p, edgeIndex }]);
      });
    },
    /** この点の近くに点を持つ線（の番号）ごとに visit を呼ぶ（同じ線は1回だけ） */
    forEachNear(p, pointNo, visit) {
      const cx = Math.floor(p.x / OVERLAP_PX);
      const cy = Math.floor(p.y / OVERLAP_PX);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const cell = cells.get(keyOf(cx + dx, cy + dy));
          if (!cell) continue;
          for (const q of cell) {
            const ddx = q.p.x - p.x;
            const ddy = q.p.y - p.y;
            if (ddx * ddx + ddy * ddy < OVERLAP_PX2) visit(q.edgeIndex, pointNo);
          }
        }
      }
    },
  };
}

function overlaps(points, index) {
  // 線ごとに「近くにあった点の数」を数える。同じ点で同じ線を2回数えないように、最後に数えた点の番号を覚えておく
  const counts = new Map();
  const lastPoint = new Map();
  points.forEach((p, pointNo) =>
    index.forEachNear(p, pointNo, (edgeIndex, no) => {
      if (lastPoint.get(edgeIndex) === no) return;
      lastPoint.set(edgeIndex, no);
      counts.set(edgeIndex, (counts.get(edgeIndex) ?? 0) + 1);
    }),
  );
  return [...counts.values()].filter((n) => n / points.length > OVERLAP_RATIO).length;
}

/**
 * @param {Record<string, { x: number, y: number }>} centers ノードの中心（線の端点）
 * @param {Record<string, { x1: number, y1: number, x2: number, y2: number }>} boxes ノードの四角（アイコン + キャプション）
 * @param {{ id: string, source: string, target: string }[]} edges
 * @returns {Record<string, number>} 曲げる線の id → 曲げ量（まっすぐの線は含めない）
 */
export function edgeCurves(centers, boxes, edges) {
  const index = createPointIndex();
  const curves = {};
  const allBoxes = Object.entries(boxes);
  edges.forEach((e, edgeIndex) => {
    const a = centers[e.source];
    const b = centers[e.target];
    if (!a || !b) return;
    const obstacles = allBoxes.filter(([id]) => id !== e.source && id !== e.target).map(([, bx]) => bx);
    let best = null;
    for (const d of CANDIDATES) {
      const points = curvePoints(a, b, d);
      const hitScore = nodeHits(points, obstacles) * 10;
      // ノードに当たるだけで今までの一番より悪いなら、線との重なりは数えなくてよい（結果は同じ）
      if (best && hitScore >= best.score) continue;
      const score = hitScore + overlaps(points, index);
      if (!best || score < best.score) best = { d, points, score };
      if (score === 0) break;
    }
    index.add(best.points, edgeIndex);
    if (best.d !== 0) curves[e.id] = best.d;
  });
  return curves;
}
