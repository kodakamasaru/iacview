// 索引の画面: 絞り込みと一覧の表
import { h } from './dom.js';
import { findingMarks } from './findingMarks.js';
import { iconOf } from './icons.js';
import { facetRows, indexMatches, sortedIndex } from './indexTable.js';

// 絞り込みで、最初に見せる値の数
const FACET_PREVIEW = 6;

/** @param {{ model: object, state: object, actions: object, els: object, focusId: () => string | null, diffOn: () => boolean }} ctx */
export function createIndexPage(ctx) {
  const indexCondition = () => ({ filters: ctx.state.indexFilters, query: ctx.state.indexQuery });

  /** 絞り込みの値 1 つ */
  function facetValue(facetKey, { label, count, selected }) {
    return h('li', {}, h('label', { class: 'facet-value' }, [
      h('input', { type: 'checkbox', checked: selected ? true : null, onChange: () => ctx.actions.toggleFacet(facetKey, label) }),
      h('span', { class: 'facet-label', title: label }, label),
      h('span', { class: 'facet-count' }, String(count)),
    ]));
  }

  function facetBlock({ key, label, values }) {
    const open = ctx.state.indexOpenFacets.includes(key) || values.length <= FACET_PREVIEW + 2;
    const hidden = open ? [] : values.slice(FACET_PREVIEW).filter((v) => !v.selected);
    const shown = values.filter((v) => !hidden.includes(v));
    return h('section', { class: 'facet' }, [
      h('h2', {}, label),
      h('ul', {}, shown.map((v) => facetValue(key, v))),
      hidden.length ? h('button', { type: 'button', class: 'facet-more', onClick: () => ctx.actions.openFacet(key) }, `ほか ${hidden.length} 件`) : null,
    ]);
  }

  const INDEX_COLUMNS = Object.freeze([{ key: 'kind', label: '種類' }, { key: 'name', label: '名前' }, { key: 'place', label: null }]);

  /** 表の 1 行。押すと今の視点のまま詳細を開く */
  function indexRow(node, placeOf) {
    const icon = iconOf(node);
    const open = () => ctx.actions.selectNode(node.id);
    return h('tr', { class: 'index-row', 'aria-selected': String(ctx.focusId() === node.id), 'data-diff': ctx.diffOn() ? node.diff : null, onClick: open }, [
      h('td', { class: 'index-kind' }, [icon ? h('img', { src: icon, alt: '', width: 20, height: 20 }) : null, h('span', {}, node.kind)]),
      h('td', { class: 'index-name', title: node.fullName ?? node.name }, h('button', { type: 'button', onClick: (evt) => { evt.stopPropagation(); open(); } }, node.name)),
      h('td', { class: 'index-place', title: placeOf(node.id) }, placeOf(node.id)),
      h('td', { class: 'index-finding' }, findingMarks([node.id], ctx.model.findings)),
    ]);
  }

  function indexTable(ids) {
    const nodeById = new Map(ctx.model.nodes.map((n) => [n.id, n]));
    const place = ctx.model.views.index.facets.find((f) => f.key === 'place');
    const placeOf = (id) => place.values[id]?.[0] ?? '';
    const head = (column) => h('th', { 'aria-sort': ctx.state.indexSort === column.key ? 'ascending' : null }, h('button', { type: 'button', onClick: () => ctx.actions.sortIndex(column.key) }, column.label ?? place.label));
    return h('table', { class: 'index-table' }, [
      h('thead', {}, h('tr', {}, [...INDEX_COLUMNS.map(head), h('th', {}, '問題')])),
      h('tbody', {}, sortedIndex(ids, ctx.state.indexSort, ctx.model).map((id) => indexRow(nodeById.get(id), placeOf))),
    ]);
  }

  /** 索引の一覧。図の視点では隠す */
  function renderIndex() {
    const shown = ctx.state.view === 'index' && !ctx.model.views.index.empty;
    ctx.els.index.hidden = !shown;
    if (!shown) return;
    const condition = indexCondition();
    const ids = indexMatches(ctx.model, condition);
    const filtered = condition.query.trim() || Object.values(condition.filters).some((list) => list.length);
    if (ctx.els.indexQuery.value !== ctx.state.indexQuery) ctx.els.indexQuery.value = ctx.state.indexQuery;
    ctx.els.indexCount.replaceChildren(`${ids.length} / ${ctx.model.views.index.nodes.length} 件`, ...(filtered ? [h('button', { type: 'button', class: 'index-clear', onClick: () => ctx.actions.clearIndex() }, '解除')] : []));
    const [facetTop, tableTop] = [ctx.els.indexFacets.scrollTop, ctx.els.indexTable.scrollTop];
    ctx.els.indexFacets.replaceChildren(...facetRows(ctx.model, condition).map(facetBlock));
    ctx.els.indexTable.replaceChildren(ids.length ? indexTable(ids) : h('p', { class: 'index-empty' }, '該当なし'));
    ctx.els.indexFacets.scrollTop = facetTop;
    ctx.els.indexTable.scrollTop = tableTop;
  }

  return { render: renderIndex };
}
