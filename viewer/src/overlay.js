// Cytoscape の上に HTML のラベルを重ねる。
// canvas のラベルは1つの書式しか持てないので、「種類・名前・主要な設定値」を書き分けるために HTML で描く。
// パン・ズームのたびに位置を合わせる（transform だけを更新するのでレイアウトは発生しない）。
import { h } from './dom.js';
import { NODE_BOX } from './cyStyle.js';

function caption(node) {
  const { kind, name, summary } = node.data();
  return h('div', { class: 'ov-caption', 'aria-hidden': 'true' }, [
    h('span', { class: 'ov-kind' }, kind),
    h('span', { class: 'ov-name' }, name),
    summary ? h('span', { class: 'ov-summary' }, summary) : null,
  ]);
}

function groupHead(node) {
  const { kind, name, summary, icon } = node.data();
  return h('div', { class: `ov-group ${node.classes().join(' ')}`, 'aria-hidden': 'true' }, [
    icon ? h('img', { src: icon, alt: '', width: 28, height: 28 }) : null,
    h('span', { class: 'ov-group-text' }, [
      h('span', { class: 'ov-group-kind' }, kind),
      h('span', { class: 'ov-group-name' }, name),
      summary ? h('span', { class: 'ov-group-summary' }, summary) : null,
    ]),
  ]);
}

// 開閉ボタンの大きさと、枠の右上からの余白（px）。ズームしても大きさを変えず、いつでも押しやすくする
const TOGGLE_SIZE = 26;
const TOGGLE_INSET = 6;
// 枠がこの大きさ（px）より小さく描かれているときはボタンを出さない（全体を見ているときに、ボタンだけが目立つのを防ぐ）
const TOGGLE_MIN_FRAME = { width: 72, height: 48 };

// 指摘のマークとアイコンの間（px）
const MARK_GAP = 2;

/** リンターのような指摘のマーク（✕ error / ▲ warning と件数）。クリックは下のノードに通す */
function findingMarks(node) {
  const { errors, warnings } = node.data();
  return h('div', { class: 'ov-marks', 'aria-hidden': 'true' }, [
    errors ? h('span', { class: 'ov-mark ov-mark-error' }, `✕ ${errors}`) : null,
    warnings ? h('span', { class: 'ov-mark ov-mark-warning' }, `▲ ${warnings}`) : null,
  ]);
}

/** 枠の開閉ボタン（開いている枠は内側の右上に −、畳んだ枠はアイコンの右横に +） */
function toggleButton(node, onToggle) {
  const open = node.data('role') === 'group';
  const label = `${node.data('kind')} ${node.data('name')} を${open ? '畳む' : '開く'}`;
  return h('button', { type: 'button', class: 'ov-toggle', 'aria-label': label, title: label, onClick: () => onToggle(node.id()) }, open ? '−' : '+');
}

/**
 * @param {HTMLElement} host
 * @param {import('cytoscape').Core} cy
 * @param {{ isToggleable?: (id: string) => boolean, onToggle?: (id: string) => void }} [options] 開閉ボタンを出す枠と、押したときの動き
 */
export function createOverlay(host, cy, { isToggleable = () => false, onToggle = () => {} } = {}) {
  const layer = h('div', { class: 'overlay' });
  host.append(layer);
  let items = [];
  let toggles = [];
  let marks = [];
  let frame = 0;

  function position() {
    const zoom = cy.zoom();
    items.forEach(({ node, el, isGroup }) => {
      const bb = node.renderedBoundingBox({ includeLabels: false, includeOverlays: false, includeUnderlays: false });
      const x = isGroup ? bb.x1 : (bb.x1 + bb.x2) / 2 - (NODE_BOX.captionWidth / 2) * zoom;
      const y = isGroup ? bb.y1 : bb.y2 + NODE_BOX.captionGap * zoom;
      el.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
      el.classList.toggle('is-faded', node.hasClass('faded'));
      el.classList.toggle('is-selected', node.hasClass('selected'));
    });
    marks.forEach(({ node, el }) => {
      const bb = node.renderedBoundingBox({ includeLabels: false, includeOverlays: false, includeUnderlays: false });
      // アイコンと右横の開閉ボタンに重ならないよう、左上の外側に置く
      el.style.transform = `translate(${bb.x1 - MARK_GAP}px, ${bb.y1}px) translate(-100%, -50%)`;
      el.classList.toggle('is-faded', node.hasClass('faded'));
    });
    toggles.forEach(({ node, el, isOpen }) => {
      const bb = node.renderedBoundingBox({ includeLabels: false, includeOverlays: false, includeUnderlays: false });
      // 開いた枠は内側の右上、畳んだ枠（アイコン）は右横に上端をそろえて置く。
      // アイコンより上にはみ出すと、上にある枠の見出しの文字に重なる（ボタンの大きさは倍率で変えないので、縮めるほど重なる）
      const [x, y] = isOpen ? [bb.x2 - TOGGLE_SIZE - TOGGLE_INSET, bb.y1 + TOGGLE_INSET] : [bb.x2 + MARK_GAP, bb.y1];
      const tooSmall = isOpen ? bb.w < TOGGLE_MIN_FRAME.width || bb.h < TOGGLE_MIN_FRAME.height : bb.w < TOGGLE_SIZE;
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.hidden = tooSmall;
      el.classList.toggle('is-faded', node.hasClass('faded'));
    });
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      position();
    });
  }

  /** 要素を入れ替えたあとに呼ぶ */
  function build() {
    items = cy.nodes().map((node) => {
      const isGroup = node.data('role') === 'group';
      return { node, isGroup, el: isGroup ? groupHead(node) : caption(node) };
    });
    toggles = cy
      .nodes()
      .filter((node) => node.data('role') !== 'leaf' && isToggleable(node.id()))
      .map((node) => ({ node, isOpen: node.data('role') === 'group', el: toggleButton(node, onToggle) }));
    marks = cy
      .nodes()
      .filter((node) => node.data('errors') || node.data('warnings'))
      .map((node) => ({ node, el: findingMarks(node) }));
    layer.replaceChildren(...items.map((i) => i.el), ...marks.map((m) => m.el), ...toggles.map((t) => t.el));
    position();
  }

  cy.on('render', schedule);
  return { build, refresh: schedule };
}
