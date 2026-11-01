// 索引の絞り込みと並び（DOM に依存しない純粋関数）。軸の中は「または」、軸どうしは「かつ」で絞る。
const matchesFacet = (facet, id, selected) => !selected?.length || selected.some((label) => facet.values[id]?.includes(label));

function matchesQuery(node, facets, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [node.name, node.fullName, node.kind, node.address, ...facets.flatMap((f) => f.values[node.id] ?? [])].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}

/** 条件に合う ID。except の軸の条件は見ない（その軸の件数を数えるため） */
function matching(model, { filters, query }, except = null) {
  const { nodes, facets = [] } = model.views.index;
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  return nodes.filter((id) => {
    const node = nodeById.get(id);
    return node && matchesQuery(node, facets, query) && facets.every((f) => f.key === except || matchesFacet(f, id, filters[f.key]));
  });
}

export const indexMatches = (model, condition) => matching(model, condition);

/** 絞り込める軸か: 値が 2 つ以上あるか、値の無いリソースと分けられる */
const narrows = (f) => f.order.length > 1 || (f.order.length === 1 && Object.values(f.values).some((labels) => labels.length === 0));

/** 絞り込みの欄: 絞り込める軸だけ。件数は、ほかの軸と文字の条件で絞った数 */
export function facetRows(model, condition) {
  return (model.views.index.facets ?? [])
    .filter(narrows)
    .map((f) => {
      const ids = matching(model, condition, f.key);
      const selected = condition.filters[f.key] ?? [];
      const values = f.order
        .map((label) => ({ label, count: ids.filter((id) => f.values[id]?.includes(label)).length, selected: selected.includes(label) }))
        .filter((v) => v.count > 0 || v.selected);
      return { key: f.key, label: f.label, values };
    });
}

/** 表の並び。種類は導出した順のまま */
export function sortedIndex(ids, by, model) {
  if (by === 'kind') return ids;
  const place = model.views.index.facets?.find((f) => f.key === 'place');
  const nameOf = new Map(model.nodes.map((n) => [n.id, n.name]));
  const keyOf = (id) => (by === 'place' ? (place?.values[id]?.[0] ?? '') : (nameOf.get(id) ?? id));
  return ids.toSorted((a, b) => keyOf(a).localeCompare(keyOf(b)) || (nameOf.get(a) ?? a).localeCompare(nameOf.get(b) ?? b));
}
