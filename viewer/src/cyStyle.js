// Cytoscape のスタイル。色は styles.css の CSS 変数から読んで、定義を1か所にまとめている。
// ノードはアイコンだけを描き、名前や設定値は overlay.js が HTML で重ねる（文字の大きさや太さを混ぜられるようにするため）。

/**
 * ノードはアイコンの大きさにして、矢印がアイコンに刺さるようにする。
 * キャプションは overlay.js が HTML で描くが、レイアウトで場所を空けるために同じ文字列を透明なラベルとしても持たせる。
 */
export const NODE_BOX = Object.freeze({ icon: 52, captionWidth: 176, captionGap: 6 });
export const GROUP_PADDING = 34;
/** 枠の見出し（アイコン + 種類 + 名前）が収まる幅 */
export const GROUP_MIN_WIDTH = 250;
export const GROUP_MIN_HEIGHT = 120;

/** Cytoscape は oklch() を解釈できないので、canvas に塗って rgb() に変換する */
function toRgb(color) {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

export function readTokens() {
  const css = getComputedStyle(document.documentElement);
  const raw = (name) => css.getPropertyValue(name).trim();
  const color = (name) => toRgb(raw(name));
  return {
    canvas: color('--canvas'),
    ink: color('--ink'),
    inkSoft: color('--ink-soft'),
    edge: color('--edge'),
    font: raw('--font-ui').replaceAll("'", ''),
    views: { network: color('--view-network'), permission: color('--view-permission'), data: color('--view-data'), flow: color('--view-flow'), deploy: color('--view-deploy'), unified: color('--view-unified') },
    diff: { added: color('--diff-added'), removed: color('--diff-removed'), changed: color('--diff-changed'), unchanged: color('--diff-unchanged') },
    frame: {
      account: color('--frame-account'),
      region: color('--frame-region'),
      network: color('--frame-network'),
      publicLine: color('--frame-public'),
      publicFill: color('--frame-public-fill'),
      privateLine: color('--frame-private'),
      privateFill: color('--frame-private-fill'),
      warning: color('--warning'),
    },
  };
}

function nodeStyles(t) {
  return [
    {
      selector: 'node',
      style: {
        shape: 'round-rectangle',
        width: NODE_BOX.icon,
        height: NODE_BOX.icon,
        'background-opacity': 0,
        'border-width': 0,
        'background-image': 'data(icon)',
        'background-fit': 'contain',
        label: 'data(caption)',
        'text-opacity': 0,
        'text-valign': 'bottom',
        'text-margin-y': NODE_BOX.captionGap,
        'text-wrap': 'wrap',
        'text-max-width': NODE_BOX.captionWidth,
        'font-family': t.font,
        'font-size': 12,
        'line-height': 1.35,
        'transition-property': 'opacity',
        'transition-duration': 180,
      },
    },
    { selector: 'node[!icon]', style: { 'background-image': 'none' } },
    {
      // 枠の表記: 角は丸めない、左上にアイコン（アイコンと名前は overlay で描く）
      selector: 'node.group',
      style: {
        shape: 'rectangle',
        label: '',
        'background-image': 'none',
        'background-opacity': 0,
        'border-width': 1.5,
        'border-color': t.inkSoft,
        padding: GROUP_PADDING,
        // Cytoscape の min-width は余白を含まない内側の幅なので、ELK に渡す外寸から余白を引く
        'min-width': GROUP_MIN_WIDTH - GROUP_PADDING * 2,
        'min-height': GROUP_MIN_HEIGHT - GROUP_PADDING * 2,
      },
    },
    { selector: 'node.group.account', style: { 'border-color': t.frame.account } },
    { selector: 'node.group.region', style: { 'border-style': 'dashed', 'border-color': t.frame.region } },
    { selector: 'node.group.role-network', style: { 'border-color': t.frame.network } },
    { selector: 'node.group.public-subnet', style: { 'border-width': 0, 'background-color': t.frame.publicFill, 'background-opacity': 1 } },
    { selector: 'node.group.private-subnet', style: { 'border-width': 0, 'background-color': t.frame.privateFill, 'background-opacity': 1 } },
    { selector: 'node.collapsed', style: { 'border-width': 1.5, 'border-style': 'dashed', 'border-color': t.inkSoft } },
  ];
}

// 線の太さは種類でも選択でも変えない（種類は色、事実か推定かは線種、選択は周りを薄くして見分ける）。太くするのは差分だけ
const LINE_WIDTH = 1.3;

function edgeStyles(t, viewName, labelEnd) {
  const accent = t.views[viewName];
  return [
    {
      selector: 'edge',
      style: {
        width: LINE_WIDTH,
        'curve-style': 'bezier',
        'line-color': t.edge,
        'target-arrow-color': t.edge,
        'source-arrow-color': t.edge,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 1,
        label: 'data(label)',
        'font-family': t.font,
        'font-size': 11,
        color: t.ink,
        'text-background-color': t.canvas,
        'text-background-opacity': 0.92,
        'text-background-padding': 2,
        'text-wrap': 'wrap',
        'text-max-width': 190,
        'transition-property': 'opacity, width, line-color',
        'transition-duration': 180,
      },
    },
    // 線種（実線/破線）は「事実か推定か」専用にする。矢じりの形と太さは種類で変えない
    // 推定した線は数が多くラベルが重なるので、普段はラベルを隠し、選んだノードの周りだけ出す
    { selector: 'edge.inferred', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4], 'text-opacity': 0 } },
    { selector: 'edge.inferred.neighbor, edge.inferred.selected', style: { 'text-opacity': 1 } },
    { selector: 'edge.bidirectional', style: { 'source-arrow-shape': 'triangle' } },
    // ほかのノードの上を通る・重なる線は、edgeRouting.js が決めた量だけ曲げる
    { selector: 'edge.curved', style: { 'curve-style': 'unbundled-bezier', 'control-point-distances': 'data(curve)', 'control-point-weights': 0.5 } },
    // 権限の線は、線が広がる側の端にラベルを置く（中央だと線が集まって重なる）
    ...(viewName === 'permission' ? [{ selector: 'edge', style: { label: '', [`${labelEnd}-label`]: 'data(label)', [`${labelEnd}-text-offset`]: 72, 'text-rotation': 'none' } }] : []),
    // 処理フローの全体では線のラベルを出さない（選んだ範囲だけ）
    ...(viewName === 'flow' || viewName === 'deploy' ? [{ selector: 'edge', style: { 'text-opacity': 0 } }, { selector: 'edge.neighbor, edge.selected', style: { 'text-opacity': 1 } }] : []),

    { selector: '.faded', style: { opacity: 0.14 } },
    { selector: 'node.selected', style: { 'underlay-color': accent, 'underlay-opacity': 0.14, 'underlay-padding': 6, 'underlay-shape': 'round-rectangle' } },
    { selector: 'edge.neighbor, edge.selected', style: { 'line-color': accent, 'target-arrow-color': accent, 'source-arrow-color': accent } },
  ];
}

/**
 * 統合ビュー: 線の色でレイヤー（各視点の色）を見分ける。ネットワークと権限の線は数が多いので、
 * ラベルは選んだノードの周りだけに出す。非表示のレイヤーは display: none（配置は変えない）
 */
function layerStyles(t) {
  const colored = (layer, extra = {}) => ({
    selector: `edge.layer-${layer}`,
    style: { 'line-color': t.views[layer], 'target-arrow-color': t.views[layer], 'source-arrow-color': t.views[layer], ...extra },
  });
  return [
    colored('network', { 'text-opacity': 0 }),
    // 線のラベルは数が多いと重なって読めないので、選んだノードの周りだけに出す
    colored('data', { 'text-opacity': 0 }),
    colored('permission', { 'text-opacity': 0, 'text-rotation': 'autorotate' }),
    { selector: 'edge.neighbor, edge.selected', style: { 'text-opacity': 1 } },
    // 選んだときもレイヤーの色のまま（どのレイヤーの線か分かるように）
    { selector: 'edge.layer-network.neighbor', style: { 'line-color': t.views.network, 'target-arrow-color': t.views.network, 'source-arrow-color': t.views.network } },
    { selector: 'edge.layer-data.neighbor', style: { 'line-color': t.views.data, 'target-arrow-color': t.views.data, 'source-arrow-color': t.views.data } },
    { selector: 'edge.layer-permission.neighbor', style: { 'line-color': t.views.permission, 'target-arrow-color': t.views.permission, 'source-arrow-color': t.views.permission } },
    { selector: 'edge.layer-off', style: { display: 'none' } },
  ];
}

/**
 * 差分モード: 色は「追加・削除・変更」に使う（レイヤーや種類の色より優先するので最後に置く）。
 * 変わっていない線は薄いグレーにして、変わったところだけが目に入るようにする。線種（推定の破線）はそのまま
 */
function diffStyles(t) {
  const colored = (status, extra = {}) => ({
    selector: `edge.diff-${status}`,
    style: { 'line-color': t.diff[status], 'target-arrow-color': t.diff[status], 'source-arrow-color': t.diff[status], ...extra },
  });
  const marked = (status, extra = {}) => ({
    selector: `node.diff-${status}`,
    style: { 'underlay-color': t.diff[status], 'underlay-opacity': 0.28, 'underlay-padding': 8, 'underlay-shape': 'round-rectangle', ...extra },
  });
  return [
    colored('unchanged', { opacity: 0.4, 'text-opacity': 0 }),
    colored('added', { width: 3, 'text-opacity': 1 }),
    colored('changed', { width: 3, 'text-opacity': 1 }),
    colored('removed', { width: 2.4, opacity: 0.8, 'text-opacity': 1 }),
    marked('added'),
    marked('changed'),
    marked('removed', { opacity: 0.55 }),
    // 選んだときにほかを薄くするのは、差分の見た目より優先する
    { selector: '.faded', style: { opacity: 0.14 } },
  ];
}

/**
 * @param {ReturnType<typeof readTokens>} t
 * @param {string} viewName
 * @param {{ diff?: boolean }} [options] diff: 差分モード
 */
export function cyStyle(t, viewName, { diff = false, labelEnd = 'target' } = {}) {
  return [...nodeStyles(t), ...edgeStyles(t, viewName, labelEnd), ...(viewName === 'unified' ? layerStyles(t) : []), ...(diff ? diffStyles(t) : [])];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const INFERRED_DASH = '6 4';

/** 矢じり（Cytoscape の target-arrow-shape に合わせる）。線の終点は x=26 */
const ARROW_HEAD = 'M26 1 L33 5 L26 9 Z';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, val]) => el.setAttribute(k, String(val)));
  return el;
}

/** 凡例の線のサンプル（SVG）。cyStyle のエッジと同じ線種・矢じりで描く */
function swatch({ color, width = LINE_WIDTH, dash = '' }) {
  const svg = svgEl('svg', { width: 34, height: 10, 'aria-hidden': 'true' });
  svg.append(svgEl('line', { x1: 1, y1: 5, x2: 26, y2: 5, stroke: color, 'stroke-width': width, 'stroke-dasharray': dash }), svgEl('path', { d: ARROW_HEAD, fill: color }));
  return svg;
}

/** 統合ビューの凡例・切り替えボタン用の線のサンプル */
export function layerSwatch(layer, t) {
  return swatch({ color: t.views[layer] });
}

const LEGEND_SPECS = Object.freeze({
  fact: {},
  inferred: { dash: INFERRED_DASH },
});

export function legendSwatch(kind, t) {
  return swatch({ color: t.edge, ...LEGEND_SPECS[kind] });
}

/** 差分の凡例の線のサンプル */
export function diffSwatch(status, t) {
  return swatch({ color: t.diff[status], width: status === 'unchanged' ? 1.6 : 3 });
}
