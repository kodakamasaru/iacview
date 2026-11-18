import cytoscape from 'cytoscape';
import elk from 'cytoscape-elk';
import { projectView, visibleOwner, orderByOrigin, rangeOf, selectableOn, withinRange } from './graph.js';
import { cyStyle, readTokens, legendSwatch, layerSwatch, diffSwatch } from './cyStyle.js';
import { renderPanel } from './panel.js';
import { withoutRemoved } from './diff.js';
import { VIEWS, VIEW_NAMES, LAYERS, LAYER_NAMES, CERTAINTY_LEGEND, DIFF_LEGEND } from './views.js';
import { h } from './dom.js';
import { embedded } from './embedded.js';
import { parseHash, writeHash } from './hash.js';
import { createIndexPage } from './indexPage.js';
import { NOT_SELECTED, axisOfNode, createPermissionPage, isPermissionPage, permissionItem as itemOf, permissionRows } from './permissionPage.js';
import { axisGroups, permissionGraph, realNodeId } from './permissionTable.js';
import { createOverlay } from './overlay.js';
import { gridLayout } from './gridLayout.js';
import { fitViewport, centerViewport } from './viewport.js';
import { edgeCurves } from './edgeRouting.js';
import { GROUP_PADDING, GROUP_MIN_WIDTH, GROUP_MIN_HEIGHT } from './cyStyle.js';

cytoscape.use(elk);

const FIT_PADDING = 84;
const SWITCH_FADE_MS = 160;
// 検索で飛んだときのズーム（文字が読める大きさ）
const FOCUS_ZOOM = 1;
// 寄せるときの倍率の上限。小さい枠を開いても、これ以上は大きくしない（アイコンと文字がちょうど読める大きさ）
const READABLE_ZOOM = 1;
// 処理フローの範囲を出すときの下限（文字が読める大きさ）
const RANGE_MIN_ZOOM = 0.7;
// 拡大・縮小ボタン（とキー）1回で変える倍率
const ZOOM_STEP = 1.4;
const ZOOM_MS = 180;
const FOCUS_MS = 350;
// この距離（px）以上動かしたらドラッグ（パン）とみなす
const DRAG_THRESHOLD = 4;
// 粒度を変えたあとに寄せる先: { kind: 'all' } / { kind: 'open', id }（開いた枠に寄る）/ { kind: 'close', id }（畳んだ枠を中央に）
let pendingFit = null;
// 詳細パネルの幅（CSS の --panel-width）。選択中は図の右側がこの幅だけ隠れる
let panelWidth = 0;

function layoutOptions(viewName, elements) {
  if (!showsGraph()) return { name: 'preset', fit: false, animate: false };
  if (VIEWS[viewName].layout.kind === 'grid') {
    const positions = gridLayout(elements);
    return { name: 'preset', fit: false, animate: false, positions: (node) => positions[node.id()] };
  }
  const { direction, layerGap, nodeGap, elk: extra = {} } = VIEWS[viewName].layout;
  return {
    name: 'elk',
    fit: false,
    animate: false,
    nodeDimensionsIncludeLabels: true,
    elk: {
      algorithm: 'layered',
      'elk.direction': direction,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.spacing.nodeNodeBetweenLayers': layerGap,
      'elk.spacing.nodeNode': nodeGap,
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      ...extra,
    },
    // 枠（Region / ネットワーク / サブネット）の余白と最小幅を ELK にも伝えないと、Cytoscape 側の枠と重なる
    nodeLayoutOptions: (node) =>
      node.isParent()
        ? {
            'elk.padding': `[top=${GROUP_PADDING},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
            'elk.nodeSize.constraints': 'MINIMUM_SIZE',
            'elk.nodeSize.minimum': `(${GROUP_MIN_WIDTH}, ${GROUP_MIN_HEIGHT})`,
          }
        : {},
  };
}

let state = {
  ...parseHash(),
  collapsed: Object.fromEntries(VIEW_NAMES.map((v) => [v, new Set()])),
  flowRoots: [],
  indexSort: 'kind',
  indexOpenFacets: [],
  permissionQuery: '',
  permissionGroups: {},
  permissionPolicy: null,
};

// ---------- DOM ----------

const els = {
  body: document.body,
  tabs: document.querySelector('.views'),
  diffBar: document.getElementById('diff-bar'),
  legend: document.getElementById('legend'),
  findingCount: document.getElementById('finding-count'),
  canvas: document.getElementById('cy'),
  index: document.getElementById('index'),
  indexFacets: document.getElementById('index-facets'),
  indexTable: document.getElementById('index-table'),
  indexQuery: document.getElementById('index-query'),
  indexCount: document.getElementById('index-count'),
  perm: document.getElementById('perm'),
  permQuery: document.getElementById('perm-query'),
  permAxes: document.getElementById('perm-axes'),
  permList: document.getElementById('perm-list'),
  permHead: document.getElementById('perm-head'),
  permBody: document.getElementById('perm-body'),
  panel: document.getElementById('panel'),
  emptyNote: document.getElementById('empty-note'),
  search: document.getElementById('search'),
  zoomIn: document.getElementById('zoom-in'),
  zoomOut: document.getElementById('zoom-out'),
  zoomFit: document.getElementById('zoom-fit'),
  searchList: document.getElementById('search-list'),
};

let pendingFocus = null;

let model = null;
// 読み込んだモデル。差分を切ったときは、ここから削除したものを除いて見せる
let loadedModel = null;
let afterModel = null;
let tokens = null;
let cy = null;
let overlay = null;
let renderedGraphKey = null;
let renderedFocus = null;

// ---------- 粒度（サービス単位 / リソース単位） ----------
// サービス単位 = 構成図のサービスの枠（svc:）をすべて畳んだ状態。線も枠どうしにまとまる

const serviceFrames = () => model.views.unified?.serviceFrames ?? [];

const permissionPage = () => isPermissionPage(model, state);
const permissionItem = () => itemOf(model, state);


/** 図を出すか。索引と権限の表では出さない */
function showsGraph() {
  if (state.view === 'index') return false;
  return !permissionPage() || state.permissionMode === 'graph';
}


function detailLevel() {
  const collapsed = state.collapsed.unified;
  return serviceFrames().every((f) => collapsed.has(f)) ? 'service' : 'resource';
}

/** 選んでいるノード（その線だけは往復を向きごとに分けて出す） */
function focusId() {
  return state.selection?.type === 'node' ? state.selection.id : null;
}

// ---------- 差分モード（model/cli.mjs diff で作った、2つの時点を比べたモデルのとき） ----------

function hasDiff() {
  return Boolean(model?.meta?.diff);
}

/** 差分モードで見ているか（色を「追加・削除・変更」に使い、ラベルに印を付ける） */
function diffOn() {
  return hasDiff() && state.diff;
}

function applyDiffMode() {
  if (!hasDiff()) return;
  afterModel ??= withoutRemoved(loadedModel);
  model = state.diff ? loadedModel : afterModel;
}

/** 差分を見ていないときは、削除したものの選択と、差分の絞り込みを残さない（URL から開いたときも） */
function withoutDiffLeftovers(next) {
  if (!hasDiff() || next.diff) return next;
  const removedNode = (id) => loadedModel.nodes.find((n) => n.id === id)?.diff === 'removed';
  const removedEdges = new Set(Object.values(loadedModel.views).flatMap((v) => v.edges.filter((e) => e.diff === 'removed').map((e) => e.id)));
  const { selection } = next;
  const stale = (selection?.type === 'node' && removedNode(selection.id)) || (selection?.type === 'edge' && selection.ids.every((id) => removedEdges.has(id)));
  const { diff: _diff, ...filters } = next.indexFilters;
  return { ...next, selection: stale ? null : selection, indexFilters: filters };
}

function projectOptions() {
  return { focus: focusId(), diff: diffOn() };
}

const actions = {
  selectNode: (id) => setState({ selection: { type: 'node', id } }),
  // 図にノードがあるリソースはノードの詳細、無いリソース（ファイアウォール、タスク定義など）はリソースの詳細を開く
  // 視点は変えない。図に出ていないものは、持ち主を選んだまま詳細だけ開く
  openResource: (address) => setState({ selection: model.nodes.some((n) => n.id === address) ? { type: 'node', id: address } : { type: 'resource', address } }),
  toggleFacet: (key, label) => {
    const current = state.indexFilters[key] ?? [];
    const next = current.includes(label) ? current.filter((x) => x !== label) : [...current, label];
    setState({ indexFilters: { ...state.indexFilters, [key]: next } });
  },
  openFacet: (key) => setState({ indexOpenFacets: [...state.indexOpenFacets, key] }),
  sortIndex: (indexSort) => setState({ indexSort }),
  queryIndex: (indexQuery) => setState({ indexQuery }),
  clearIndex: () => setState({ indexFilters: {}, indexQuery: '' }),
  selectEdge: (ids) => setState({ selection: { type: 'edge', ids } }),
  clear: () => setState({ selection: null, flowRoots: [] }),
  // 処理フローを、選んだノードの上流と下流だけにする。自分で押したときだけ図を組み替える
  toggleRange: () => {
    if (state.flowRoots.length === 0) viewportBeforeRange = { zoom: cy.zoom(), pan: { ...cy.pan() } };
    setState({ flowRoots: state.flowRoots.length ? [] : selectableOn(model, 'flow', state.selection?.id ?? state.selection?.address) });
  },
  toggleProblems: () => setState({ selection: state.selection?.type === 'problems' ? null : { type: 'problems' } }),
  // 表の名前を押すと、その軸に移る
  togglePermissionPolicy: (key) => setState({ permissionPolicy: state.permissionPolicy === key ? null : key }),
  showPermission: (permissionAxis, permissionItem) => {
    const group = axisGroups(model, permissionAxis, '').find((g) => g.items.some((item) => item.key === permissionItem))?.group;
    setState({ permissionAxis, permissionItem, permissionGroups: { ...state.permissionGroups, [`${permissionAxis}|${group}`]: true } });
  },
  setPermissionAxis: (permissionAxis) => setState({ permissionAxis, permissionItem: null }),
  setPermissionGroup: (group, open) => setState({ permissionGroups: { ...state.permissionGroups, [`${state.permissionAxis}|${group}`]: open } }),
  setPermissionMode: (permissionMode) => setState({ permissionMode }),
  queryPermission: (permissionQuery) => setState({ permissionQuery }),
  switchView: (view) => setState({ view, flowRoots: [], ...(view === 'permission' && focusId() && model.views.permission.table ? { permissionAxis: axisOfNode(model, state, focusId()), permissionItem: focusId() } : {}), selection: ['node', 'resource', 'problems'].includes(state.selection?.type) ? state.selection : null }),
  // 枠の開閉。開いたときは、その枠を選んで中が見える大きさまで寄る（1 つのサービスだけ中を見る操作）
  toggleCollapse: (id) => {
    const current = state.collapsed[state.view];
    const opening = current.has(id);
    const next = new Set(opening ? [...current].filter((x) => x !== id) : [...current, id]);
    pendingFit = { kind: opening ? 'open' : 'close', id };
    setState({ collapsed: { ...state.collapsed, [state.view]: next }, ...(opening ? { selection: { type: 'node', id } } : {}) });
  },
  // 検索から: 畳んだ枠の中にあれば開いて、選択してそこへ寄る
  focusNode: (id) => {
    const { parents } = model.views[state.view];
    const ancestors = [];
    for (let cur = parents[id]; cur; cur = parents[cur]) ancestors.push(cur);
    const collapsed = new Set([...state.collapsed[state.view]].filter((g) => !ancestors.includes(g)));
    pendingFocus = id;
    setState({ selection: { type: 'node', id }, code: null, collapsed: { ...state.collapsed, [state.view]: collapsed } });
  },
  // + / - は全体の粒度を切り替える（1 つのサービスだけ見るときは、枠をダブルクリック）
  setDetail: (level) => {
    pendingFit = { kind: 'all' };
    const frames = serviceFrames();
    const current = state.collapsed.unified;
    const next = level === 'service' ? new Set([...current, ...frames]) : new Set([...current].filter((g) => !frames.includes(g)));
    setState({ collapsed: { ...state.collapsed, unified: next } });
  },
  toggleDiff: () => hasDiff() && setState({ diff: !state.diff }),
  toggleLayer: (layer) =>
    setState({ layers: state.layers.includes(layer) ? state.layers.filter((l) => l !== layer) : LAYER_NAMES.filter((l) => l === layer || state.layers.includes(l)) }),
};

const pageContext = {
  get model() {
    return model;
  },
  get state() {
    return state;
  },
  actions,
  get els() {
    return els;
  },
  focusId,
  diffOn,
};
const indexPage = createIndexPage(pageContext);
const permissionView = createPermissionPage(pageContext);

function setState(patch) {
  state = withoutDiffLeftovers({ ...state, ...patch });
  applyDiffMode();
  render();
}

function renderTabs() {
  els.tabs.replaceChildren(
    ...VIEW_NAMES.map((v) =>
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          class: 'view-tab',
          style: { '--tab-color': `var(--view-${v})` },
          'aria-selected': String(v === state.view),
          onClick: () => actions.switchView(v),
        },
        [h('span', { class: 'num' }, VIEWS[v].key), h('span', { class: 'ja' }, VIEWS[v].ja)],
      ),
    ),
  );
}

/** エディタのステータスバーのような指摘の合計。押すと詳細パネルに一覧を開閉する */
function findingCount() {
  const findings = model.findings ?? [];
  if (findings.length === 0) return [];
  const count = (severity) => findings.filter((x) => x.severity === severity).length;
  const unevaluated = count('unevaluated');
  const label = `問題（エラー ${count('error')} 件、警告 ${count('warning')} 件、未評価 ${unevaluated} 件）`;
  return [
    h('button', { type: 'button', class: 'finding-count', 'aria-label': label, 'aria-expanded': String(state.selection?.type === 'problems'), title: label, onClick: () => actions.toggleProblems() }, [
      h('span', { class: 'finding-error' }, `✕ ${count('error')}`),
      h('span', { class: 'finding-warning' }, `▲ ${count('warning')}`),
      unevaluated ? h('span', { class: 'finding-unevaluated' }, `？ ${unevaluated}`) : null,
    ]),
  ];
}

function renderChrome() {
  els.body.dataset.view = state.view;
  const empty = model.views[state.view].empty ?? (permissionPage() && showsGraph() && permissionItem() === null ? NOT_SELECTED : undefined);
  els.emptyNote.hidden = !empty;
  els.emptyNote.textContent = empty ?? '';
  renderTabs();
  renderDiffBar();
  indexPage.render();
  permissionView.render();
  renderSearchList();
  const legendItem = (item) => h('li', {}, [legendSwatch(item.kind, tokens), item.text]);
  const byView = state.view === 'unified' ? layerToggles() : [];
  els.findingCount.replaceChildren(...findingCount());
  const unread = model.meta?.unreadModules ?? [];
  const unreadItem = unread.length ? [h('li', { class: 'legend-alert', title: unread.join('\n') }, `未読のモジュール ${unread.length} 件`)] : [];
  const unsupported = Object.entries(model.meta?.unsupported ?? {});
  const unsupportedCount = unsupported.reduce((sum, [, count]) => sum + count, 0);
  const unsupportedItem = unsupported.length ? [h('li', { class: 'legend-alert', title: unsupported.map(([type, count]) => `${type} ${count} 件`).join('\n') }, `未対応のリソース ${unsupportedCount} 件`)] : [];
  els.legend.replaceChildren(...diffLegend(), ...byView, ...CERTAINTY_LEGEND.map(legendItem), ...unreadItem, ...unsupportedItem);
}

// ---------- 検索 ----------

function searchableNodes() {
  const view = model.views[state.view];
  const groups = new Set(Object.values(view.parents));
  return view.nodes.map((id) => model.nodes.find((n) => n.id === id)).filter((n) => n && !groups.has(n.id) && n.id !== 'internet');
}

function renderSearchList() {
  els.searchList.replaceChildren(...searchableNodes().map((n) => h('option', { value: n.name, label: n.kind })));
}

/** 名前の完全一致を優先し、無ければ部分一致（大文字小文字は区別しない）の先頭 */
function findNode(query) {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const nodes = searchableNodes();
  return (nodes.find((n) => n.name.toLowerCase() === q) ?? nodes.find((n) => `${n.kind} ${n.name}`.toLowerCase().includes(q)))?.id ?? null;
}

function onSearch() {
  const id = findNode(els.search.value);
  els.search.setCustomValidity(id ? '' : '該当なし');
  els.search.reportValidity();
  if (id) actions.focusNode(id);
}

/** 粒度の切り替え（− でサービス単位、+ でリソース単位） */
/** すべての枠の展開・圧縮（拡大・縮小とは別。拡大・縮小は図の右下のボタン） */
function detailToggle() {
  const level = detailLevel();
  const step = (label, to, title) =>
    h('button', { type: 'button', class: 'detail-step', title, 'aria-label': title, disabled: level === to ? true : null, onClick: () => actions.setDetail(to) }, label);
  return h('li', { class: 'detail' }, [
    step('すべて畳む', 'service', 'サービス単位（[）'),
    step('すべて開く', 'resource', 'リソース単位（]）'),
  ]);
}

/** 統合ビューでは凡例がレイヤーの切り替えボタンを兼ねる（Shift + 1〜3 でも切り替え） */
/** 差分の線の色の凡例。図のときだけ */
function diffLegend() {
  if (!diffOn() || !showsGraph()) return [];
  return DIFF_LEGEND.map((item) => h('li', {}, [diffSwatch(item.status, tokens), item.text]));
}

/** 状態ごとの件数 1 組。0 件の状態は出さず、すべて 0 件なら組ごと出さない */
function diffCounts(label, counts) {
  const shown = DIFF_LEGEND.filter((item) => item.mark && counts[item.status] > 0);
  if (shown.length === 0) return null;
  return h('span', { class: 'diff-counts' }, [
    label,
    ...shown.map((item) => h('span', { class: 'diff-count', style: { color: `var(--diff-${item.status})` } }, `${item.mark}${counts[item.status]}`)),
  ]);
}

/** 差分の切り替えと件数。すべての視点に効くので、視点のタブの外に置く（差分のモデルのときだけ） */
function renderDiffBar() {
  els.diffBar.hidden = !hasDiff();
  if (!hasDiff()) return;
  const { nodes, edges, findings } = model.meta.diff;
  els.diffBar.replaceChildren(
    h('button', { type: 'button', class: 'layer-toggle', style: { '--layer-color': 'var(--diff-changed)' }, 'aria-pressed': String(state.diff), title: 'D', onClick: actions.toggleDiff }, ['差分']),
    ...(state.diff ? [diffCounts('リソース', nodes), diffCounts('線', edges), findings ? diffCounts('問題', findings) : null].filter(Boolean) : []),
  );
}

function layerToggles() {
  return [detailToggle(), ...LAYER_NAMES.map((layer, i) =>
    h('li', {}, [
      h(
        'button',
        {
          type: 'button',
          class: 'layer-toggle',
          style: { '--layer-color': `var(--view-${layer})` },
          'aria-pressed': String(state.layers.includes(layer)),
          title: `Shift + ${i + 1}`,
          onClick: () => actions.toggleLayer(layer),
        },
        [layerSwatch(layer, tokens), LAYERS[layer].label, LAYERS[layer].note ? h('span', { class: 'layer-note' }, LAYERS[layer].note) : null],
      ),
    ]),
  )];
}

// ---------- graph ----------

function graphKey() {
  return `${state.view}${showsGraph() ? '' : ':list'}|${[...state.collapsed[state.view]].sort().join(',')}|${diffOn() ? 'diff' : ''}|${state.flowRoots.join()}|${showsGraph() && permissionPage() ? `${state.permissionAxis}:${permissionItem()}` : ''}`;
}

async function renderGraph() {
  const key = graphKey();
  if (key === renderedGraphKey) return;
  const viewChanged = renderedGraphKey?.split('|')[0] !== key.split('|')[0];
  const subjectChanged = renderedGraphKey?.split('|')[4] !== key.split('|')[4];
  const rangeChanged = renderedRange !== state.flowRoots.join();
  renderedRange = state.flowRoots.join();
  renderedGraphKey = key;
  // 視点を変えたときだけ全体に合わせる（枠の開閉や差分の切り替えでは、見ている場所を保つ）

  if (viewChanged && cy) {
    els.canvas.classList.add('is-switching');
    await new Promise((r) => setTimeout(r, SWITCH_FADE_MS));
  }
  // 権限の図は一覧の分だけ狭い
  cy.resize();
  const elements = viewElements();
  renderedFocus = focusId();
  cy.batch(() => {
    cy.elements().remove();
    cy.add(elements);
    cy.style(cyStyle(tokens, state.view, { diff: diffOn(), labelEnd: permissionPage() && state.permissionAxis === 'target' ? 'source' : 'target' }));
  });
  // 外向きの経路（サブネット → NAT → インターネットの出入口）は、インターネットから入ってくる流れと逆向きの循環を作って
  // 配置を崩すので、レイアウトの計算からは外す（線の表示は残す）
  const layoutEles = cy.elements().not(cy.edges('.route').filter((e) => e.source().id() !== 'internet'));
  const layout = layoutEles.layout(layoutOptions(state.view, elements));
  const done = layout.promiseOn('layoutstop');
  layout.run();
  await done;
  if (viewChanged || rangeChanged || subjectChanged) fitTo(cy.elements(), { animate: false });
  if (rangeChanged && state.flowRoots.length) readRange();
  // 倍率と位置は視点ごとのものなので、視点が変わったら持ち越さない
  if (viewChanged) viewportBeforeRange = null;
  if (rangeChanged && state.flowRoots.length === 0 && viewportBeforeRange) cy.viewport(viewportBeforeRange);
  overlay.build();
  applySelection();
  els.canvas.classList.remove('is-switching');
}

/** 処理フローの範囲が長くて読めない倍率になるときは、全体を収めず、選んだノードを中心に読める倍率で出す */
function readRange() {
  if (cy.zoom() >= RANGE_MIN_ZOOM) return;
  const root = cy.getElementById(state.flowRoots[0]);
  cy.viewport({ zoom: RANGE_MIN_ZOOM, pan: centerViewport(root.position(), RANGE_MIN_ZOOM, viewport()) });
}

/** 今の視点の要素。処理フローは「範囲だけ表示」のとき、その上流と下流だけ */
function viewElements() {
  if (!showsGraph()) return [];
  if (permissionPage()) {
    if (permissionItem() === null) return [];
    const { view, nodes } = permissionGraph(model, permissionRows(model, state), state.permissionAxis, permissionItem());
    return projectView({ ...model, nodes: [...model.nodes, ...nodes], views: { ...model.views, permission: view } }, 'permission', state.collapsed.permission, projectOptions());
  }
  const projected = projectView(model, state.view, state.collapsed[state.view], projectOptions());
  if (state.view === 'deploy') return orderByOrigin(projected);
  if (state.view !== 'flow') return projected;
  return orderByOrigin(state.flowRoots.length ? withinRange(projected, rangeOf(model.views.flow.edges, state.flowRoots)) : projected);
}

/** 選ぶノードが変わったら、線だけ引き直す（配置はそのまま。選んだノードの往復の線は向きごとに分ける） */
function refreshEdges() {
  if (renderedFocus === focusId()) return;
  renderedFocus = focusId();
  const edges = viewElements().filter((e) => e.group === 'edges');
  cy.batch(() => {
    cy.edges().remove();
    cy.add(edges);
  });
}

/** 詳細パネルが右から開くので、選択した要素がパネルの下に隠れないようにずらす */
function keepVisible(target) {
  // パネルの幅は CSS の値を使う（毎回 DOM の大きさを測ると、そのたびにレイアウトの計算が走って重い）
  const visibleRight = els.canvas.clientWidth - panelWidth - 24;
  const bb = target.renderedBoundingBox();
  if (bb.x2 > visibleRight) cy.animate({ panBy: { x: visibleRight - bb.x2, y: 0 } }, { duration: 250 });
}

// 線がほかのノード（アイコンとキャプション）の上を通る・重なるときに曲げる
// （表示中の線の組み合わせが変わったときだけ計算し直す）
let routedKey = null;

function routeEdges() {
  const visible = cy.edges().not('.layer-off');
  const key = `${renderedGraphKey}|${renderedFocus}|${visible.map((e) => e.id()).join(',')}`;
  if (key === routedKey) return;
  routedKey = key;
  const leaves = cy.nodes().filter((n) => !n.isParent());
  const centers = Object.fromEntries(leaves.map((n) => [n.id(), n.position()]));
  const boxes = Object.fromEntries(leaves.map((n) => [n.id(), n.boundingBox({ includeLabels: true, includeOverlays: false, includeUnderlays: false })]));
  const curves = edgeCurves(centers, boxes, visible.map((e) => ({ id: e.id(), source: e.source().id(), target: e.target().id() })));
  cy.batch(() => {
    cy.edges().forEach((e) => {
      if (curves[e.id()] != null) e.data('curve', curves[e.id()]).addClass('curved');
      else e.removeClass('curved');
    });
  });
}

/** 非表示のレイヤーの線を隠す（配置はそのまま） */
function applyLayers() {
  cy.edges().removeClass('layer-off');
  if (state.view !== 'unified') return;
  LAYER_NAMES.filter((l) => !state.layers.includes(l)).forEach((l) => cy.edges(`.layer-${l}`).addClass('layer-off'));
  // 依存の線を出しているときは、それに含まれる権限・ネットワークの線（同じ事実の言い換え）は描かない
  if (state.layers.includes('data')) cy.edges('.covered').addClass('layer-off');
}

/** 図で選ぶノード */
function selectedNodes(sel, parents, collapsed) {
  return selectableOn(model, state.view, sel.id ?? sel.address).reduce((acc, x) => acc.union(cy.getElementById(visibleOwner(x, parents, collapsed))), cy.collection());
}

function applySelection() {
  applyLayers();
  const sel = state.selection;
  const active = sel && sel.type !== 'problems';
  const { parents } = model.views[state.view];
  const collapsed = state.collapsed[state.view];
  const isEdge = sel?.type === 'edge';
  const target = !active
    ? cy.collection()
    : isEdge
      ? cy.edges().filter((e) => e.data('edgeIds').some((id) => sel.ids.includes(id)))
      : selectedNodes(sel, parents, collapsed);
  // 枠を選んだときは中のリソースも対象にする（+ で開いた枠の中身を薄くしない）
  const scope = isEdge ? target : target.union(target.descendants());
  routeEdges();
  cy.elements().removeClass('faded selected neighbor');
  if (target.empty()) return;

  // 隠しているレイヤーの線でつながる相手は強調しない。処理フローは直接の相手でなく、上流と下流の全体
  const range = state.view === 'flow' && !isEdge ? rangeOf(model.views.flow.edges, target.map((n) => n.id())) : null;
  const edges = range ? cy.edges().filter((e) => e.data('edgeIds').some((id) => range.edges.includes(id))) : scope.connectedEdges().not('.layer-off');
  const focus = isEdge ? target.union(target.connectedNodes()) : scope.union(edges).union(edges.connectedNodes());
  const keep = focus.union(focus.ancestors());
  cy.elements().not(keep).addClass('faded');
  target.addClass('selected');
  if (!isEdge) edges.addClass('neighbor');
  keepVisible(target);
}

function initCy() {
  cy = cytoscape({
    container: els.canvas,
    wheelSensitivity: 0.25,
    // 大きな構成でも全体を1画面に収められるように、下限を低くしておく
    minZoom: 0.1,
    maxZoom: 2.5,
    boxSelectionEnabled: false,
    // 編集はしないので、ノードは掴めないようにする（クリックで詳細、背景のドラッグでパンだけ）
    autoungrabify: true,
  });
  // サービスの枠（svc:）は、右上の + / − でも開け閉めできる（ダブルクリックより見つけやすい）
  overlay = createOverlay(els.canvas, cy, { isToggleable: (id) => serviceFrames().includes(id), onToggle: (id) => actions.toggleCollapse(id) });
  // ノードや枠の上でドラッグしても、図全体を動かす（編集はしないので、掴む操作はパンにする）
  // 押してから離すまでの手ぶれでクリックが効かなくならないように、少し動くまではパンしない
  let drag = null;
  cy.on('tapstart', 'node', (evt) => (drag = { start: evt.renderedPosition, last: evt.renderedPosition, moved: false }));
  cy.on('tapdrag', (evt) => {
    if (!drag) return;
    const p = evt.renderedPosition;
    const moved = drag.moved || Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > DRAG_THRESHOLD;
    if (moved) cy.panBy({ x: p.x - drag.last.x, y: p.y - drag.last.y });
    drag = { ...drag, last: moved ? p : drag.last, moved };
  });
  cy.on('tapend', () => setTimeout(() => (drag = null)));
  const notDragged = (fn) => (evt) => !drag?.moved && fn(evt);
  cy.on('tap', 'node', notDragged((evt) => {
    const id = realNodeId(evt.target.id());
    if (model.nodes.some((n) => n.id === id)) actions.selectNode(id);
  }));
  cy.on('tap', 'edge', (evt) => actions.selectEdge(evt.target.data('edgeIds')));
  cy.on('tap', (evt) => evt.target === cy && actions.clear());
  cy.on('dbltap', 'node', (evt) => {
    const id = evt.target.id();
    const isGroup = Object.values(model.views[state.view].parents).includes(id);
    if (isGroup) actions.toggleCollapse(id);
  });
  cy.on('mouseover', 'node, edge', () => (els.canvas.style.cursor = 'pointer'));
  cy.on('mouseout', 'node, edge', () => (els.canvas.style.cursor = ''));
  window.addEventListener('resize', () => fitTo(cy.elements(), { animate: false }));
}

// ---------- render ----------

let panelTarget = null;
let renderedRange = '';
// 「範囲だけ表示」を押す前の見え方。戻すときに使う
let viewportBeforeRange = null;

/** パネルを描き直す。同じ対象なら開いた見出しとスクロールを保ち、別の対象なら先頭から見せる */
function renderDetail() {
  const key = JSON.stringify(state.selection);
  const sameTarget = key === panelTarget;
  const opened = sameTarget ? [...els.panel.querySelectorAll('details[open][data-key]')].map((d) => d.dataset.key) : [];
  const top = els.panel.scrollTop;
  els.panel.replaceChildren(renderPanel(model, state, actions));
  els.panel.querySelectorAll('details[data-key]').forEach((d) => {
    if (opened.includes(d.dataset.key)) d.open = true;
  });
  els.panel.scrollTop = sameTarget ? top : 0;
  panelTarget = key;
}

async function render() {
  writeHash(state, hasDiff());
  renderChrome();
  renderDetail();
  els.body.classList.toggle('has-selection', Boolean(state.selection));
  await renderGraph();
  refreshEdges();
  applySelection();
  if (pendingFit) {
    const fit = pendingFit;
    pendingFit = null;
    // 選択の表示で動いているパン（パネルに隠れないようにずらす動き）を止めてから寄せる
    cy.stop(true);
    const target = fit.id ? cy.getElementById(fit.id) : cy.collection();
    if (fit.kind === 'open' && target.nonempty()) fitTo(target.union(target.descendants()));
    else if (fit.kind === 'close' && target.nonempty()) centerOn(target);
    else fitTo(cy.elements());
  }
  if (pendingFocus) {
    const target = cy.getElementById(pendingFocus);
    pendingFocus = null;
    if (target.nonempty()) cy.animate({ center: { eles: target }, zoom: Math.max(cy.zoom(), FOCUS_ZOOM) }, { duration: FOCUS_MS });
  }
}

// ---------- 寄せ方 ----------

function viewport() {
  return {
    width: els.canvas.clientWidth,
    height: els.canvas.clientHeight,
    padding: FIT_PADDING,
    minZoom: cy.minZoom(),
    maxZoom: READABLE_ZOOM,
    occludedRight: state.selection ? panelWidth : 0,
  };
}

/** 要素がパネルに隠れない範囲にちょうど収まるように寄せる（読める大きさより大きくはしない） */
function fitTo(eles, { animate = true } = {}) {
  if (eles.empty()) return;
  const { zoom, pan } = fitViewport(eles.boundingBox({ includeOverlays: false, includeUnderlays: false }), viewport());
  if (animate) cy.animate({ zoom, pan }, { duration: FOCUS_MS });
  else cy.viewport({ zoom, pan });
}

/** 見える範囲（パネルに隠れていないところ）の中心を基準に、拡大・縮小する */
function zoomBy(factor) {
  const vp = viewport();
  const level = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor));
  cy.stop(true);
  cy.animate({ zoom: { level, renderedPosition: { x: (vp.width - vp.occludedRight) / 2, y: vp.height / 2 } } }, { duration: ZOOM_MS });
}

/** 倍率はそのままで、要素を見える範囲の中央に持ってくる */
function centerOn(ele) {
  cy.animate({ pan: centerViewport(ele.position(), cy.zoom(), viewport()) }, { duration: FOCUS_MS });
}

function onKey(evt) {
  if (evt.target.closest('input, textarea')) {
    if (evt.key === 'Escape') evt.target.blur();
    return;
  }
  if (state.view === 'unified' && (evt.key === '[' || evt.key === ']')) {
    actions.setDetail(evt.key === '[' ? 'service' : 'resource');
    return;
  }
  if (evt.key === '+' || evt.key === '=' || evt.key === '-') {
    zoomBy(evt.key === '-' ? 1 / ZOOM_STEP : ZOOM_STEP);
    return;
  }
  if (evt.key === '0') {
    fitTo(cy.elements());
    return;
  }
  if (evt.key === '/') {
    evt.preventDefault();
    (permissionPage() ? els.permQuery : state.view === 'index' ? els.indexQuery : els.search).focus();
    return;
  }
  // Shift + 1〜3 は統合ビューのレイヤー切り替え（evt.code で数字キーを見る。Shift で記号になるため）
  const digit = evt.code?.match(/^Digit(\d)$/)?.[1];
  if (evt.shiftKey && digit && state.view === 'unified') {
    const layer = LAYER_NAMES[Number(digit) - 1];
    if (layer) actions.toggleLayer(layer);
    return;
  }
  if (evt.key === 'd' || evt.key === 'D') {
    actions.toggleDiff();
    return;
  }
  const view = VIEW_NAMES.find((v) => VIEWS[v].key === evt.key);
  if (view) actions.switchView(view);
  if (evt.key === 'Escape') actions.clear();
}

/** 開発時のモデル。?model=samples/xxx.json で別のモデルを開ける（網羅率の確認用。パスは viewer/public 配下に限る） */
async function fetchModel() {
  const requested = new URLSearchParams(location.search).get('model');
  const modelPath = requested && /^[\w./-]+\.json$/.test(requested) && !requested.includes('..') ? requested : 'model.json';
  const res = await fetch(`${import.meta.env.BASE_URL}${modelPath}`);
  if (!res.ok) throw new Error(`model.json 読み込み失敗（HTTP ${res.status}）`);
  return res.json();
}

async function main() {
  try {
    loadedModel = embedded('infralens-model') ?? (await fetchModel());
    model = loadedModel;
  } catch (err) {
    els.panel.replaceChildren(h('div', { class: 'panel-empty' }, [h('h2', {}, '読み込み失敗'), h('p', {}, err.message), h('p', {}, [h('code', {}, 'npm run model'), ' で生成'])]));
    return;
  }
  // 統合ビューで「どの線にもつながらないもの」をまとめた枠は、最初は畳んでおく
  // 最初はサービス単位（サービスの枠をすべて畳む）で見せる
  state = withoutDiffLeftovers({ ...state, collapsed: { ...state.collapsed, unified: new Set([...(model.views.unified?.collapsed ?? []), ...serviceFrames()]) } });
  applyDiffMode();
  await document.fonts.ready;
  tokens = readTokens();
  panelWidth = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-width')) || 0;
  initCy();
  // 撮影・E2E 用（?e2e を付けたときだけ Cytoscape のインスタンスを公開して、ノードの座標を取れるようにする）
  if (new URLSearchParams(location.search).has('e2e')) window.__infralens = { cy };
  document.addEventListener('keydown', onKey);
  els.zoomIn.addEventListener('click', () => zoomBy(ZOOM_STEP));
  els.zoomOut.addEventListener('click', () => zoomBy(1 / ZOOM_STEP));
  els.zoomFit.addEventListener('click', () => fitTo(cy.elements()));
  els.indexQuery.addEventListener('input', () => actions.queryIndex(els.indexQuery.value));
  els.permQuery.addEventListener('input', () => actions.queryPermission(els.permQuery.value));
  els.search.addEventListener('change', onSearch);
  els.search.addEventListener('input', () => els.search.setCustomValidity(''));
  window.addEventListener('hashchange', () => {
    const fromHash = parseHash();
    const selectedId = (sel) => sel?.id ?? sel?.address ?? null;
    const current = selectedId(state.selection);
    const next = selectedId(fromHash.selection);
    const layersChanged = fromHash.layers.join() !== state.layers.join();
    if (fromHash.view !== state.view || next !== current || layersChanged || fromHash.diff !== state.diff || JSON.stringify(fromHash.indexFilters) !== JSON.stringify(state.indexFilters) || fromHash.indexQuery !== state.indexQuery || fromHash.permissionMode !== state.permissionMode || fromHash.permissionAxis !== state.permissionAxis || fromHash.permissionItem !== state.permissionItem) setState({ ...fromHash, flowRoots: fromHash.view === state.view ? state.flowRoots : [] });
  });
  await render();
}

main();
