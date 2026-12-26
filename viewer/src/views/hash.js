import { VIEW_NAMES, LAYER_NAMES, DEFAULT_LAYERS, PERMISSION_AXES, PERMISSION_MODES } from './views.js';

function parsedJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function facetFilters(text) {
  const value = text === null ? {} : parsedJson(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, labels]) => Array.isArray(labels) && labels.every((label) => typeof label === 'string')));
}

export function parseHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  const view = VIEW_NAMES.includes(params.get('view')) ? params.get('view') : VIEW_NAMES[0];
  const node = params.get('node');
  const resource = params.get('resource');
  const layers = params.has('layers') ? params.get('layers').split(',').filter((l) => LAYER_NAMES.includes(l)) : [...DEFAULT_LAYERS];
  const mode = params.get('mode');
  const axis = params.get('axis');
  return { view, permissionAxis: PERMISSION_AXES.some((a) => a.key === axis) ? axis : PERMISSION_AXES[0].key, permissionItem: params.get('item'), permissionMode: PERMISSION_MODES.some((m) => m.key === mode) ? mode : PERMISSION_MODES[0].key, indexFilters: facetFilters(params.get('filter')), indexQuery: params.get('q') ?? '', selection: node ? { type: 'node', id: node } : resource ? { type: 'resource', address: resource } : null, layers, diff: params.get('diff') !== '0' };
}

export function writeHash(state, hasDiff) {
  const params = new URLSearchParams({ view: state.view });
  if (state.selection?.type === 'node') params.set('node', state.selection.id);
  if (state.selection?.type === 'resource') params.set('resource', state.selection.address);
  if (state.view === 'unified') params.set('layers', state.layers.join(','));
  const filters = Object.fromEntries(Object.entries(state.indexFilters).filter(([, list]) => list.length));
  if (state.view === 'index' && Object.keys(filters).length) params.set('filter', JSON.stringify(filters));
  if (state.view === 'index' && state.indexQuery) params.set('q', state.indexQuery);
  if (state.view === 'permission') {
    params.set('mode', state.permissionMode);
    params.set('axis', state.permissionAxis);
    if (state.permissionItem) params.set('item', state.permissionItem);
  }
  if (hasDiff && !state.diff) params.set('diff', '0');
  history.replaceState(null, '', `#${params}`);
}
