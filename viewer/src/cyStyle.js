// Cytoscape のスタイル。色は styles.css の CSS 変数から読んで、定義を1か所にまとめている。
// ノードはアイコンだけを描き、名前や設定値は overlay.js が HTML で重ねる（文字の大きさや太さを混ぜられるようにするため）。

/**
 * ノードはアイコンの大きさにして、矢印がアイコンに刺さるようにする。
 * キャプションは overlay.js が HTML で描くが、レイアウトで場所を空けるために同じ文字列を透明なラベルとしても持たせる。
 */
export const NODE_BOX = Object.freeze({ icon: 52, captionWidth: 176, captionGap: 6 });
export const GROUP_PADDING = 34;
// 全リソース許可の線の太さ
const BROAD_WIDTH = 5;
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
    views: { network: color('--view-network'), iam: color('--view-iam'), data: color('--view-data'), unified: color('--view-unified') },
    diff: { added: color('--diff-added'), removed: color('--diff-removed'), changed: color('--diff-changed'), unchanged: color('--diff-unchanged') },
    aws: {
      account: color('--aws-account'),
      region: color('--aws-region'),
      vpc: color('--aws-vpc'),
      publicLine: color('--aws-public'),
      publicFill: color('--aws-public-fill'),
      privateLine: color('--aws-private'),
      privateFill: color('--aws-private-fill'),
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
    { selector: 'node.cat-warning', style: { 'underlay-color': t.aws.warning, 'underlay-opacity': 0.15, 'underlay-padding': 4 } },
    {
      // AWS のグループ表記: 角は丸めない、左上にアイコン（アイコンと名前は overlay で描く）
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
    { selector: 'node.group.account', style: { 'border-color': t.aws.account } },
    { selector: 'node.group.region', style: { 'border-style': 'dashed', 'border-color': t.aws.region } },
    { selector: 'node.group.aws_vpc', style: { 'border-color': t.aws.vpc } },
    { selector: 'node.group.public-subnet', style: { 'border-width': 0, 'background-color': t.aws.publicFill, 'background-opacity': 1 } },
    { selector: 'node.group.private-subnet', style: { 'border-width': 0, 'background-color': t.aws.privateFill, 'background-opacity': 1 } },
    { selector: 'node.collapsed', style: { 'border-width': 1.5, 'border-style': 'dashed', 'border-color': t.inkSoft } },
  ];
}

function edgeStyles(t, viewName) {
  const accent = t.views[viewName];
  return [
    {
      selector: 'edge',
      style: {
        width: 1.6,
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
    // 線種（実線/破線）は「事実か推定か」専用にする。依存の細分類は矢じりの形で見分ける
    { selector: 'edge.route', style: { 'target-arrow-shape': 'vee', width: 1.4 } },
    { selector: 'edge.assume', style: { 'target-arrow-shape': 'circle', 'arrow-scale': 0.7 } },
    { selector: 'edge.resource-policy', style: { 'target-arrow-shape': 'diamond', 'arrow-scale': 0.9 } },
    // 全リソース許可は太線（権限を絞っていない構成ほど、太い線が目立つ）
    { selector: 'edge.allow-broad', style: { width: BROAD_WIDTH, 'arrow-scale': 0.8 } },
    // 推定した線は数が多くラベルが重なるので、普段はラベルを隠し、選んだノードの周りだけ出す
    { selector: 'edge.inferred', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4], 'text-opacity': 0 } },
    { selector: 'edge.inferred.neighbor, edge.inferred.selected', style: { 'text-opacity': 1 } },
    { selector: 'edge.explicit.flow', style: { width: 2.2 } },
    { selector: 'edge.bidirectional', style: { 'source-arrow-shape': 'triangle' } },
    // ほかのノードの上を通る・重なる線は、edgeRouting.js が決めた量だけ曲げる
    { selector: 'edge.curved', style: { 'curve-style': 'unbundled-bezier', 'control-point-distances': 'data(curve)', 'control-point-weights': 0.5 } },
    // IAM はロールからリソースへの線が交差しやすいので、ラベルを線に沿わせて重なりを減らす
    ...(viewName === 'iam' ? [{ selector: 'edge', style: { 'text-rotation': 'autorotate', 'text-margin-y': -8, 'text-background-opacity': 0 } }] : []),

    { selector: '.faded', style: { opacity: 0.14 } },
    { selector: 'node.selected', style: { 'underlay-color': accent, 'underlay-opacity': 0.14, 'underlay-padding': 6, 'underlay-shape': 'round-rectangle' } },
    { selector: 'edge.neighbor, edge.selected', style: { 'line-color': accent, 'target-arrow-color': accent, 'source-arrow-color': accent, width: 2.6 } },
    { selector: 'edge.selected', style: { width: 3.6 } },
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
    colored('network', { width: 1.3, 'text-opacity': 0 }),
    // 線のラベルは数が多いと重なって読めないので、選んだノードの周りだけに出す
    colored('data', { width: 2.4, 'text-opacity': 0 }),
    colored('iam', { width: 1.4, 'text-opacity': 0, 'text-rotation': 'autorotate' }),
    // 全リソース許可は IAM 許可と同じ色で、太さだけ変える
    { selector: 'edge.layer-iam.allow-broad', style: { width: BROAD_WIDTH } },
    { selector: 'edge.layer-data.inferred', style: { width: 1.8 } },
    { selector: 'edge.neighbor, edge.selected', style: { 'text-opacity': 1 } },
    // 選んだときもレイヤーの色のまま太くする（どのレイヤーの線か分かるように）
    { selector: 'edge.neighbor', style: { width: 3 } },
    { selector: 'edge.layer-network.neighbor', style: { 'line-color': t.views.network, 'target-arrow-color': t.views.network, 'source-arrow-color': t.views.network } },
    { selector: 'edge.layer-data.neighbor', style: { 'line-color': t.views.data, 'target-arrow-color': t.views.data, 'source-arrow-color': t.views.data } },
    { selector: 'edge.layer-iam.neighbor', style: { 'line-color': t.views.iam, 'target-arrow-color': t.views.iam, 'source-arrow-color': t.views.iam } },
    { selector: 'edge.allow-broad.neighbor', style: { width: BROAD_WIDTH + 1 } },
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
export function cyStyle(t, viewName, { diff = false } = {}) {
  return [...nodeStyles(t), ...edgeStyles(t, viewName), ...(viewName === 'unified' ? layerStyles(t) : []), ...(diff ? diffStyles(t) : [])];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const INFERRED_DASH = '6 4';

/** 矢じり（Cytoscape の target-arrow-shape に合わせる）。線の終点は x=26 */
const HEADS = Object.freeze({
  triangle: ['path', { d: 'M26 1 L33 5 L26 9 Z' }],
  vee: ['path', { d: 'M26 1 L33 5 L26 9 L28.5 5 Z' }],
  circle: ['circle', { cx: 29, cy: 5, r: 3.5 }],
  diamond: ['path', { d: 'M26 5 L29.5 1.5 L33 5 L29.5 8.5 Z' }],
});

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, val]) => el.setAttribute(k, String(val)));
  return el;
}

/** 凡例の線のサンプル（SVG）。cyStyle のエッジと同じ線種・矢じりで描く */
function swatch({ color, width = 1.6, dash = '', head = 'triangle' }) {
  const svg = svgEl('svg', { width: 34, height: 10, 'aria-hidden': 'true' });
  const [tag, attrs] = HEADS[head];
  svg.append(svgEl('line', { x1: 1, y1: 5, x2: 26, y2: 5, stroke: color, 'stroke-width': width, 'stroke-dasharray': dash }), svgEl(tag, { ...attrs, fill: color }));
  return svg;
}

/** 統合ビューの凡例・切り替えボタン用の線のサンプル */
export function layerSwatch(layer, t) {
  return swatch({ color: t.views[layer], width: layer === 'data' ? 2.4 : 1.6 });
}

const LEGEND_SPECS = Object.freeze({
  sg: {},
  route: { head: 'vee' },
  assume: { head: 'circle' },
  allow: {},
  'resource-policy': { head: 'diamond' },
  'allow-broad': { width: BROAD_WIDTH },
  flow: { width: 2.2 },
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
