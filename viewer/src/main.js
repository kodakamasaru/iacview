import cytoscape from 'cytoscape';
import elk from 'cytoscape-elk';
import { projectView, visibleOwner, orderByOrigin, rangeOf, selectableOn, withinRange } from './graph/graph.js';
import { cyStyle, readTokens, legendSwatch, layerSwatch, diffSwatch } from './graph/cyStyle.js';
import { renderPanel } from './panel.js';
import { withRemovedHiddenFromViews } from './views/diff.js';
import { VIEWS, VIEW_NAMES, LAYERS, LAYER_NAMES, CERTAINTY_LEGEND, DIFF_LEGEND } from './views/views.js';
import { h } from './dom.js';
import { embedded, parsedData } from './embedded.js';
import { parseHash, writeHash } from './views/hash.js';
import { createIndexPage } from './index/indexPage.js';
import { NOT_SELECTED, axisOfNode, createPermissionPage, isPermissionPage, permissionItem as itemOf, permissionRows } from './permission/permissionPage.js';
import { axisGroups, permissionGraph, realNodeId } from './permission/permissionTable.js';
import { createOverlay } from './graph/overlay.js';
import { gridLayout } from './graph/gridLayout.js';
import { fitViewport, centerViewport } from './graph/viewport.js';
import { edgeCurves } from './graph/edgeRouting.js';
import { GROUP_PADDING, GROUP_MIN_WIDTH, GROUP_MIN_HEIGHT } from './graph/cyStyle.js';

cytoscape.use(elk);

const FIT_PADDING = 84;
const SWITCH_FADE_MS = 160;
const FOCUS_ZOOM = 1;
const READABLE_ZOOM = 1;
const RANGE_MIN_ZOOM = 0.7;
const ZOOM_STEP = 1.4;
const ZOOM_MS = 180;
const FOCUS_MS = 350;
const DRAG_THRESHOLD = 4;
let pendingFit = null;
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
let loadedModel = null;
let afterModel = null;
let tokens = null;
let cy = null;
let overlay = null;
let renderedGraphKey = null;
let renderedFocus = null;

const serviceFrames = () => model.views.unified?.serviceFrames ?? [];

const permissionPage = () => isPermissionPage(model, state);
const permissionItem = () => itemOf(model, state);

function showsGraph() {
  if (state.view === 'index') return false;
  return !permissionPage() || state.permissionMode === 'graph';
}

function detailLevel() {
  const collapsed = state.collapsed.unified;
  return serviceFrames().every((f) => collapsed.has(f)) ? 'service' : 'resource';
}

function withSelectionShown(next) {
  const id = next.selection?.type === 'node' ? next.selection.id : null;
  const { parents } = model.views[next.view];
  const ancestors = new Set();
  for (let cur = id && parents[id]; cur; cur = parents[cur]) ancestors.add(cur);
  if (ancestors.size === 0) return next;
  return { ...next, collapsed: { ...next.collapsed, [next.view]: new Set([...next.collapsed[next.view]].filter((g) => !ancestors.has(g))) } };
}

function focusId() {
  return state.selection?.type === 'node' ? state.selection.id : null;
}

function hasDiff() {
  return Boolean(model?.meta?.diff);
}

function diffOn() {
  return hasDiff() && state.diff;
}

function applyDiffMode() {
  if (!hasDiff()) return;
  afterModel ??= withRemovedHiddenFromViews(loadedModel);
  model = state.diff ? loadedModel : afterModel;
}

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
  toggleRange: () => {
    if (state.flowRoots.length === 0) viewportBeforeRange = { zoom: cy.zoom(), pan: { ...cy.pan() } };
    setState({ flowRoots: state.flowRoots.length ? [] : selectableOn(model, 'flow', state.selection?.id ?? state.selection?.address) });
  },
  toggleProblems: () => setState({ selection: state.selection?.type === 'problems' ? null : { type: 'problems' } }),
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
  toggleCollapse: (id) => {
    const current = state.collapsed[state.view];
    const opening = current.has(id);
    const next = new Set(opening ? [...current].filter((x) => x !== id) : [...current, id]);
    pendingFit = { kind: opening ? 'open' : 'close', id };
    setState({ collapsed: { ...state.collapsed, [state.view]: next }, ...(opening ? { selection: { type: 'node', id } } : {}) });
  },
  focusNode: (id) => {
    pendingFocus = id;
    setState(withSelectionShown({ ...state, selection: { type: 'node', id }, code: null }));
  },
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

function searchableNodes() {
  const view = model.views[state.view];
  const groups = new Set(Object.values(view.parents));
  const ranged = state.view === 'flow' && state.flowRoots.length ? new Set(rangeOf(model.views.flow.edges, state.flowRoots).nodes) : null;
  return view.nodes
    .filter((id) => !ranged || ranged.has(id))
    .map((id) => model.nodes.find((n) => n.id === id))
    .filter((n) => n && !groups.has(n.id) && n.id !== 'internet');
}

const searchLabel = (n) => `${n.name}（${n.kind}）`;

function renderSearchList() {
  els.searchList.replaceChildren(...searchableNodes().map((n) => h('option', { value: searchLabel(n) })));
}

function findNode(query) {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const nodes = searchableNodes();
  const exact = (text) => text.toLowerCase() === q;
  return (nodes.find((n) => exact(searchLabel(n))) ?? nodes.find((n) => exact(n.name)) ?? nodes.find((n) => `${n.kind} ${n.name}`.toLowerCase().includes(q)))?.id ?? null;
}

function onSearch() {
  const id = findNode(els.search.value);
  els.search.setCustomValidity(id ? '' : '該当なし');
  els.search.reportValidity();
  if (id) actions.focusNode(id);
}

function detailToggle() {
  const level = detailLevel();
  const step = (label, to, title) =>
    h('button', { type: 'button', class: 'detail-step', title, 'aria-label': title, disabled: level === to ? true : null, onClick: () => actions.setDetail(to) }, label);
  return h('li', { class: 'detail' }, [
    step('すべて畳む', 'service', 'サービス単位（[）'),
    step('すべて開く', 'resource', 'リソース単位（]）'),
  ]);
}

function diffLegend() {
  if (!diffOn() || !showsGraph()) return [];
  return DIFF_LEGEND.map((item) => h('li', { 'data-diff': item.status }, [diffSwatch(item.status, tokens), item.text]));
}

function diffCounts(label, counts) {
  const shown = DIFF_LEGEND.filter((item) => item.mark && counts[item.status] > 0);
  if (shown.length === 0) return null;
  return h('span', { class: 'diff-counts' }, [
    label,
    ...shown.map((item) => h('span', { class: 'diff-count', style: { color: `var(--diff-${item.status})` } }, `${item.mark}${counts[item.status]}`)),
  ]);
}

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

  if (viewChanged && cy) {
    els.canvas.classList.add('is-switching');
    await new Promise((r) => setTimeout(r, SWITCH_FADE_MS));
  }
  cy.resize();
  const elements = viewElements();
  renderedFocus = focusId();
  cy.batch(() => {
    cy.elements().remove();
    cy.add(elements);
    cy.style(cyStyle(tokens, state.view, { diff: diffOn(), labelEnd: permissionPage() && state.permissionAxis === 'target' ? 'source' : 'target' }));
    applyLayers();
    applyMarks();
  });
  const layoutEles = cy.elements().not(outboundRoutesThatWouldLoopLayout());
  const layout = layoutEles.layout(layoutOptions(state.view, elements));
  const done = layout.promiseOn('layoutstop');
  layout.run();
  await done;
  if (viewChanged || rangeChanged || subjectChanged) fitTo(cy.elements(), { animate: false });
  if (rangeChanged && state.flowRoots.length) readRange();
  if (viewChanged) viewportBeforeRange = null;
  if (rangeChanged && state.flowRoots.length === 0 && viewportBeforeRange) cy.viewport(viewportBeforeRange);
  overlay.build();
  applySelection();
  els.canvas.classList.remove('is-switching');
}

function outboundRoutesThatWouldLoopLayout() {
  return cy.edges('.route').filter((e) => e.source().id() !== 'internet');
}

function readRange() {
  if (cy.zoom() >= RANGE_MIN_ZOOM) return;
  const root = cy.getElementById(state.flowRoots[0]);
  cy.viewport({ zoom: RANGE_MIN_ZOOM, pan: centerViewport(root.position(), RANGE_MIN_ZOOM, viewport()) });
}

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

function refreshEdges() {
  if (renderedFocus === focusId()) return;
  renderedFocus = focusId();
  const edges = viewElements().filter((e) => e.group === 'edges');
  cy.batch(() => {
    cy.edges().remove();
    cy.add(edges);
  });
}

function keepVisible(target) {
  const visibleRight = els.canvas.clientWidth - panelWidth - 24;
  const bb = target.renderedBoundingBox();
  if (bb.x2 > visibleRight) cy.animate({ panBy: { x: visibleRight - bb.x2, y: 0 } }, { duration: 250 });
}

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

function applyLayers() {
  cy.edges().removeClass('layer-off');
  if (state.view !== 'unified') return;
  LAYER_NAMES.filter((l) => !state.layers.includes(l)).forEach((l) => cy.edges(`.layer-${l}`).addClass('layer-off'));
  if (state.layers.includes('data')) cy.edges('.covered').addClass('layer-off');
}

function selectedNodes(sel, parents, collapsed) {
  return selectableOn(model, state.view, sel.id ?? sel.address).reduce((acc, x) => acc.union(cy.getElementById(visibleOwner(x, parents, collapsed))), cy.collection());
}

function selectionScope() {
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
  return { target, scope: isEdge ? target : target.union(target.descendants()), isEdge };
}

function applyMarks() {
  const { target, scope, isEdge } = selectionScope();
  for (const [name, marked] of Object.entries(selectionMarks(target, scope, isEdge))) {
    const current = cy.elements(`.${name}`);
    current.not(marked).removeClass(name);
    marked.not(current).addClass(name);
  }
  return target;
}

function applySelection() {
  applyLayers();
  routeEdges();
  const target = applyMarks();
  if (target.nonempty()) keepVisible(target);
}

function selectionMarks(target, scope, isEdge) {
  const none = cy.collection();
  if (target.empty()) return { faded: none, selected: none, neighbor: none };
  const range = state.view === 'flow' && !isEdge ? rangeOf(model.views.flow.edges, target.map((n) => n.id())) : null;
  const edges = range ? cy.edges().filter((e) => e.data('edgeIds').some((id) => range.edges.includes(id))) : scope.connectedEdges().not('.layer-off');
  const focus = isEdge ? target.union(target.connectedNodes()) : scope.union(edges).union(edges.connectedNodes());
  const keep = focus.union(focus.ancestors());
  return { faded: cy.elements().not(keep), selected: target, neighbor: isEdge ? none : edges };
}

function initCy() {
  cy = cytoscape({
    container: els.canvas,
    wheelSensitivity: 0.25,
    minZoom: 0.1,
    maxZoom: 2.5,
    boxSelectionEnabled: false,
    autoungrabify: true,
  });
  overlay = createOverlay(els.canvas, cy, { isToggleable: (id) => serviceFrames().includes(id), onToggle: (id) => actions.toggleCollapse(id) });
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

let panelTarget = null;
let renderedRange = '';
let viewportBeforeRange = null;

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

function fitTo(eles, { animate = true } = {}) {
  if (eles.empty()) return;
  const { zoom, pan } = fitViewport(eles.boundingBox({ includeOverlays: false, includeUnderlays: false }), viewport());
  if (animate) cy.animate({ zoom, pan }, { duration: FOCUS_MS });
  else cy.viewport({ zoom, pan });
}

function zoomBy(factor) {
  const vp = viewport();
  const level = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor));
  cy.stop(true);
  cy.animate({ zoom: { level, renderedPosition: { x: (vp.width - vp.occludedRight) / 2, y: vp.height / 2 } } }, { duration: ZOOM_MS });
}

function centerOn(ele) {
  cy.animate({ pan: centerViewport(ele.position(), cy.zoom(), viewport()) }, { duration: FOCUS_MS });
}

function onKey(evt) {
  if (evt.target.closest('input, textarea')) {
    if (evt.key === 'Escape') {
      evt.preventDefault();
      evt.target.blur();
    }
    return;
  }
  if (evt.ctrlKey || evt.metaKey || evt.altKey) return;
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
  // https://github.com/mdn/content/blob/main/files/en-us/web/api/keyboardevent/code/index.md
  const digitKeyEvenWithShift = evt.code?.match(/^Digit(\d)$/)?.[1];
  if (evt.shiftKey && digitKeyEvenWithShift && state.view === 'unified') {
    const layer = LAYER_NAMES[Number(digitKeyEvenWithShift) - 1];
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

async function fetchModel() {
  const requested = new URLSearchParams(location.search).get('model');
  const modelPath = requested && /^[\w./-]+\.json$/.test(requested) && !requested.includes('..') ? requested : 'model.json';
  const res = await fetch(`${import.meta.env.BASE_URL}${modelPath}`);
  if (!res.ok) throw new Error(`model.json 読み込み失敗（HTTP ${res.status}）`);
  return parsedData(await res.text());
}

async function main() {
  try {
    loadedModel = embedded('iacview-model') ?? (await fetchModel());
    model = loadedModel;
  } catch (err) {
    els.panel.replaceChildren(h('div', { class: 'panel-empty' }, [h('h2', {}, '読み込み失敗'), h('p', {}, err.message), h('p', {}, [h('code', {}, 'pnpm run model'), ' で生成'])]));
    return;
  }
  state = withSelectionShown(withoutDiffLeftovers({ ...state, collapsed: { ...state.collapsed, unified: new Set([...(model.views.unified?.collapsed ?? []), ...serviceFrames()]) } }));
  applyDiffMode();
  await document.fonts.ready;
  tokens = readTokens();
  panelWidth = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-width')) || 0;
  initCy();
  if (new URLSearchParams(location.search).has('e2e')) window.__iacview = { cy };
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
    if (fromHash.view !== state.view || next !== current || layersChanged || fromHash.diff !== state.diff || JSON.stringify(fromHash.indexFilters) !== JSON.stringify(state.indexFilters) || fromHash.indexQuery !== state.indexQuery || fromHash.permissionMode !== state.permissionMode || fromHash.permissionAxis !== state.permissionAxis || fromHash.permissionItem !== state.permissionItem) setState(withSelectionShown({ ...state, ...fromHash, flowRoots: fromHash.view === state.view ? state.flowRoots : [] }));
  });
  await render();
}

main();
