// 差分を見ないときのモデル（DOM に依存しない純粋関数）。差分のモデルは削除したものも持つので、それを除くと後の時点の見え方になる。
function afterView(view, removedResources) {
  const removedNodes = new Set(view.removedNodes);
  const removedEdges = new Set(view.edges.filter((e) => e.diff === 'removed').map((e) => e.id));
  const keep = {
    ...view,
    nodes: view.nodes.filter((id) => !removedNodes.has(id)),
    parents: Object.fromEntries(Object.entries(view.parents).filter(([id]) => !removedNodes.has(id))),
    edges: view.edges.filter((e) => !removedEdges.has(e.id)),
  };
  // 前にだけあった軸と値、削除したノードの値は除く
  if (view.facets) {
    keep.facets = view.facets
      .filter((f) => f.key !== 'diff' && !f.removed)
      .map(({ removedLabels = [], ...f }) => ({ ...f, order: f.order.filter((label) => !removedLabels.includes(label)), values: Object.fromEntries(Object.entries(f.values).filter(([id]) => !removedNodes.has(id))) }));
  }
  if (view.table) keep.table = { ...view.table, rows: view.table.rows.filter((r) => r.diff !== 'removed' && !removedEdges.has(r.id)).map((r) => ({ ...r, sources: r.sources.filter((s) => !removedResources.has(s.id)) })) };
  return keep;
}

/** 名前の解決に使うので model.nodes は残し、各視点からだけ除く */
export function withoutRemoved(model) {
  const removedResources = new Set(model.nodes.filter((n) => n.diff === 'removed').map((n) => n.id));
  return { ...model, views: Object.fromEntries(Object.entries(model.views).map(([name, view]) => [name, afterView(view, removedResources)])) };
}
