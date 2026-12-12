export const NODE_BOX = Object.freeze({ icon: 52, captionWidth: 176, captionGap: 6 });
export const GROUP_PADDING = 34;
export const GROUP_MIN_WIDTH = 250;
export const GROUP_MIN_HEIGHT = 120;

// https://github.com/cytoscape/cytoscape.js/blob/master/documentation/md/style.md
function asRgbForCytoscape(cssColor) {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = cssColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

export function readTokens() {
  const css = getComputedStyle(document.documentElement);
  const raw = (name) => css.getPropertyValue(name).trim();
  const color = (name) => asRgbForCytoscape(raw(name));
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

function invisibleCaptionReservingLayoutSpace(t) {
  return {
    label: 'data(captionForLayout)',
    'text-opacity': 0,
    'text-valign': 'bottom',
    'text-margin-y': NODE_BOX.captionGap,
    'text-wrap': 'wrap',
    'text-max-width': NODE_BOX.captionWidth,
    'font-family': t.font,
    'font-size': 12,
    'line-height': 1.35,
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
        ...invisibleCaptionReservingLayoutSpace(t),
        'transition-property': 'opacity',
        'transition-duration': 180,
      },
    },
    { selector: 'node[!icon]', style: { 'background-image': 'none' } },
    {
      selector: 'node.group',
      style: {
        shape: 'rectangle',
        label: '',
        'background-image': 'none',
        'background-opacity': 0,
        'border-width': 1.5,
        'border-color': t.inkSoft,
        padding: GROUP_PADDING,
        'min-width': GROUP_MIN_WIDTH - GROUP_PADDING * 2,
        'min-width-bias-left': '0%',
        'min-width-bias-right': '100%',
        'min-height': GROUP_MIN_HEIGHT - GROUP_PADDING * 2,
        'min-height-bias-top': '0%',
        'min-height-bias-bottom': '100%',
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
    { selector: 'edge.inferred', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4], 'text-opacity': 0 } },
    { selector: 'edge.inferred.neighbor, edge.inferred.selected', style: { 'text-opacity': 1 } },
    { selector: 'edge.bidirectional', style: { 'source-arrow-shape': 'triangle' } },
    { selector: 'edge.curved', style: { 'curve-style': 'unbundled-bezier', 'control-point-distances': 'data(curve)', 'control-point-weights': 0.5 } },
    ...(viewName === 'permission' ? [{ selector: 'edge', style: { label: '', [`${labelEnd}-label`]: 'data(label)', [`${labelEnd}-text-offset`]: 72, 'text-rotation': 'none' } }] : []),
    ...(viewName === 'flow' || viewName === 'deploy' ? [{ selector: 'edge', style: { 'text-opacity': 0 } }, { selector: 'edge.neighbor, edge.selected', style: { 'text-opacity': 1 } }] : []),

    { selector: 'node.selected', style: { 'underlay-color': accent, 'underlay-opacity': 0.14, 'underlay-padding': 6, 'underlay-shape': 'round-rectangle' } },
    { selector: 'edge.neighbor, edge.selected', style: { 'line-color': accent, 'target-arrow-color': accent, 'source-arrow-color': accent } },
  ];
}

function layerStyles(t) {
  const colored = (layer, extra = {}) => ({
    selector: `edge.layer-${layer}`,
    style: { 'line-color': t.views[layer], 'target-arrow-color': t.views[layer], 'source-arrow-color': t.views[layer], ...extra },
  });
  return [
    colored('network', { 'text-opacity': 0 }),
    colored('data', { 'text-opacity': 0 }),
    colored('permission', { 'text-opacity': 0, 'text-rotation': 'autorotate' }),
    { selector: 'edge.neighbor, edge.selected', style: { 'text-opacity': 1 } },
    { selector: 'edge.layer-network.neighbor', style: { 'line-color': t.views.network, 'target-arrow-color': t.views.network, 'source-arrow-color': t.views.network } },
    { selector: 'edge.layer-data.neighbor', style: { 'line-color': t.views.data, 'target-arrow-color': t.views.data, 'source-arrow-color': t.views.data } },
    { selector: 'edge.layer-permission.neighbor', style: { 'line-color': t.views.permission, 'target-arrow-color': t.views.permission, 'source-arrow-color': t.views.permission } },
    { selector: 'edge.layer-off', style: { display: 'none' } },
  ];
}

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
  ];
}

const FADE_UNSELECTED = Object.freeze({ selector: '.faded', style: { opacity: 0.14 } });

export function cyStyle(t, viewName, { diff = false, labelEnd = 'target' } = {}) {
  const lowestToHighestPrecedence = [nodeStyles(t), edgeStyles(t, viewName, labelEnd), viewName === 'unified' ? layerStyles(t) : [], diff ? diffStyles(t) : [], [FADE_UNSELECTED]];
  return lowestToHighestPrecedence.flat();
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const INFERRED_DASH = '6 4';

const SWATCH = Object.freeze({ width: 34, height: 10, lineStart: 1, lineEnd: 26, arrowLength: 7, arrowHalfWidth: 4 });
const SWATCH_MIDDLE = SWATCH.height / 2;
const ARROW_HEAD = `M${SWATCH.lineEnd} ${SWATCH_MIDDLE - SWATCH.arrowHalfWidth} L${SWATCH.lineEnd + SWATCH.arrowLength} ${SWATCH_MIDDLE} L${SWATCH.lineEnd} ${SWATCH_MIDDLE + SWATCH.arrowHalfWidth} Z`;

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, val]) => el.setAttribute(k, String(val)));
  return el;
}

function swatch({ color, width = LINE_WIDTH, dash = '' }) {
  const svg = svgEl('svg', { width: SWATCH.width, height: SWATCH.height, 'aria-hidden': 'true' });
  svg.append(svgEl('line', { x1: SWATCH.lineStart, y1: SWATCH_MIDDLE, x2: SWATCH.lineEnd, y2: SWATCH_MIDDLE, stroke: color, 'stroke-width': width, 'stroke-dasharray': dash }), svgEl('path', { d: ARROW_HEAD, fill: color }));
  return svg;
}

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

export function diffSwatch(status, t) {
  return swatch({ color: t.diff[status], width: status === 'unchanged' ? 1.6 : 3 });
}
