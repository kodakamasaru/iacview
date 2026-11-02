// 寄せ方の計算（DOM に依存しない純粋関数）。
// Cytoscape の fit は画面全体に合わせて maxZoom まで拡大するので、小さい枠を開くと大きくなりすぎ、
// 右の詳細パネルに隠れる部分にも図を置いてしまう。ここでは「パネルに隠れない範囲」に「読める大きさまで」で収める。

/**
 * @typedef {{ width: number, height: number, padding: number, minZoom: number, maxZoom: number, occludedRight?: number }} Viewport
 *   occludedRight: 右側で詳細パネルに隠れている幅（px）
 */

const visibleWidth = (vp) => vp.width - (vp.occludedRight ?? 0);

/**
 * 四角（モデル座標）を見える範囲の中央に、ちょうど収まる倍率で置く
 * @param {{ x1: number, y1: number, x2: number, y2: number }} bb
 * @param {Viewport} vp
 * @returns {{ zoom: number, pan: { x: number, y: number } }}
 */
export function fitViewport(bb, vp) {
  const w = Math.max(bb.x2 - bb.x1, 1);
  const h = Math.max(bb.y2 - bb.y1, 1);
  const fit = Math.min((visibleWidth(vp) - vp.padding * 2) / w, (vp.height - vp.padding * 2) / h);
  const zoom = Math.min(vp.maxZoom, Math.max(vp.minZoom, fit));
  return { zoom, pan: centerViewport({ x: (bb.x1 + bb.x2) / 2, y: (bb.y1 + bb.y2) / 2 }, zoom, vp) };
}

/**
 * 点（モデル座標）を、倍率はそのままで見える範囲の中央に持ってくるパン
 * @param {{ x: number, y: number }} point
 * @param {number} zoom
 * @param {Viewport} vp
 */
export function centerViewport(point, zoom, vp) {
  return { x: visibleWidth(vp) / 2 - point.x * zoom, y: vp.height / 2 - point.y * zoom };
}

/**
 * 範囲の表示を解除したときに戻す倍率と位置。範囲の解除が視点の切り替えによるときは戻さない（倍率と位置は視点ごとのもの）
 * @param {{ rangeEnded: boolean, viewChanged: boolean, saved: { zoom: number, pan: { x: number, y: number } } | null }} change
 */
export function viewportToRestore({ rangeEnded, viewChanged, saved }) {
  return rangeEnded && !viewChanged ? saved : null;
}
