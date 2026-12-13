import { deriveModel } from './model.mjs';

const DIFF_STATUS = Object.freeze({ added: 'added', removed: 'removed', changed: 'changed', unchanged: 'unchanged' });

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const PLACEMENT = new Set(['in-network', 'in-subnet', 'route-table']);

function unionFacts(before, after) {
  const resourceIds = new Set(after.resources.map((r) => r.id));
  const relationIds = new Set(after.relations.map((r) => r.id));
  const beforeOnly = (r) => !relationIds.has(r.id) && !(PLACEMENT.has(r.type) && resourceIds.has(r.from));
  return {
    ...after,
    resources: [...after.resources, ...before.resources.filter((r) => !resourceIds.has(r.id))],
    relations: [...after.relations, ...before.relations.filter(beforeOnly)],
    sources: { ...before.sources, ...after.sources },
  };
}

const edgeSignature = (e) => ({ label: e.label, basis: e.basis, actions: [...(e.actions ?? [])].sort(), bidirectional: e.bidirectional });
const nodeSignature = (n) => ({ kind: n.kind, name: n.name, summary: n.summary, settings: n.settings });

function annotate(afterItem, beforeItem, signature) {
  if (!beforeItem) return { ...afterItem, diff: DIFF_STATUS.added };
  if (!afterItem) return { ...beforeItem, diff: DIFF_STATUS.removed };
  return { ...afterItem, diff: sameJson(signature(beforeItem), signature(afterItem)) ? DIFF_STATUS.unchanged : DIFF_STATUS.changed };
}

function withBefore(edge, beforeEdge) {
  if (edge.diff !== DIFF_STATUS.changed) return edge;
  const changedKeys = ['label', 'basis'].filter((k) => edge[k] !== beforeEdge[k]);
  return changedKeys.length ? { ...edge, before: Object.fromEntries(changedKeys.map((k) => [k, beforeEdge[k]])) } : edge;
}

function mergedFacets(after, before, beforeOnly) {
  const beforeByKey = new Map((before?.facets ?? []).map((f) => [f.key, f]));
  const keys = [...new Set([...(after?.facets ?? []), ...(before?.facets ?? [])].map((f) => f.key))];
  return keys.map((key) => {
    const a = after?.facets?.find((f) => f.key === key);
    const b = beforeByKey.get(key);
    const values = { ...Object.fromEntries(beforeOnly.filter((id) => b?.values[id]).map((id) => [id, b.values[id]])), ...(a?.values ?? {}) };
    const afterOrder = a?.order ?? [];
    const removedLabels = (b?.order ?? []).filter((label) => !afterOrder.includes(label));
    return { ...(a ?? b), values, order: [...afterOrder, ...removedLabels], ...(removedLabels.length ? { removedLabels } : {}), ...(a ? {} : { removed: true }) };
  });
}

function mergedTable(after, before) {
  const afterIds = new Set((after?.rows ?? []).map((r) => r.id));
  const removed = (before?.rows ?? []).filter((r) => !afterIds.has(r.id)).map((r) => ({ ...r, diff: DIFF_STATUS.removed }));
  return { ...(after ?? before), rows: [...(after?.rows ?? []), ...removed], scopes: { ...before?.scopes, ...after?.scopes } };
}

function withSameStatusCoverage(edges) {
  const statusOf = new Map(edges.map((e) => [e.id, e.diff]));
  return edges.map((e) => {
    if (!e.coveredBy) return e;
    const coveredBy = e.coveredBy.filter((id) => statusOf.get(id) === e.diff);
    if (coveredBy.length) return { ...e, coveredBy };
    const { coveredBy: _dropped, ...rest } = e;
    return rest;
  });
}

function diffView(union, after, before) {
  const afterEdges = new Map((after?.edges ?? []).map((e) => [e.id, e]));
  const beforeEdges = new Map((before?.edges ?? []).map((e) => [e.id, e]));
  const afterNodes = new Set(after?.nodes ?? []);
  const nodeIds = new Set([...afterNodes, ...(before?.nodes ?? [])]);
  const removedNodes = union.nodes.filter((id) => nodeIds.has(id) && !afterNodes.has(id));
  const nodes = union.nodes.filter((id) => nodeIds.has(id));
  const unionIds = new Set(union.edges.map((e) => e.id));
  const shownNodes = new Set(nodes);
  const missed = [...new Set([...afterEdges.keys(), ...beforeEdges.keys()])]
    .filter((id) => !unionIds.has(id))
    .map((id) => afterEdges.get(id) ?? beforeEdges.get(id))
    .filter((e) => shownNodes.has(e.source) && shownNodes.has(e.target));
  const annotated = [...union.edges.filter((e) => afterEdges.has(e.id) || beforeEdges.has(e.id)), ...missed]
    .map((e) => withBefore(annotate(afterEdges.get(e.id), beforeEdges.get(e.id), edgeSignature), beforeEdges.get(e.id)));
  const shown = { ...union, nodes, edges: withSameStatusCoverage(annotated), ...(removedNodes.length ? { removedNodes } : {}) };
  if (union.facets) shown.facets = mergedFacets(after, before, removedNodes);
  if (union.table) shown.table = mergedTable(after?.table, before?.table);
  return shown;
}

const DIFF_LABELS = Object.freeze({ [DIFF_STATUS.added]: '追加', [DIFF_STATUS.removed]: '削除', [DIFF_STATUS.changed]: '変更' });

function withDiffFacet(view, nodeById) {
  const statuses = new Map(view.nodes.map((id) => [id, nodeById.get(id)?.diff]));
  const order = Object.keys(DIFF_LABELS).filter((s) => [...statuses.values()].includes(s)).map((s) => DIFF_LABELS[s]);
  if (order.length === 0) return view;
  const values = Object.fromEntries([...statuses].map(([id, s]) => [id, DIFF_LABELS[s] ? [DIFF_LABELS[s]] : []]));
  return { ...view, facets: [{ key: 'diff', label: '差分', order, values }, ...view.facets] };
}

function countByStatus(items) {
  const unique = [...new Map(items.map((x) => [x.id, x.diff])).values()];
  return Object.fromEntries([DIFF_STATUS.added, DIFF_STATUS.removed, DIFF_STATUS.changed].map((s) => [s, unique.filter((d) => d === s).length]));
}

const findingKey = (x) => JSON.stringify([x.rule, x.target]);

const isEvaluated = (x) => x.severity !== 'unevaluated';

function diffFindings(findings, beforeFindings) {
  const evaluatedBefore = new Set(beforeFindings.filter(isEvaluated).map(findingKey));
  const stillReported = new Set(findings.map(findingKey));
  return {
    findings: findings.map((x) => ({ ...x, diff: evaluatedBefore.has(findingKey(x)) || !isEvaluated(x) ? DIFF_STATUS.unchanged : DIFF_STATUS.added })),
    resolved: beforeFindings.filter((x) => isEvaluated(x) && !stillReported.has(findingKey(x))),
  };
}

export function deriveDiffModel(before, after, findings, beforeFindings = []) {
  const compared = diffFindings(findings ?? [], beforeFindings);
  const [beforeModel, afterModel, unionModel] = [deriveModel(before), deriveModel(after, compared.findings), deriveModel(unionFacts(before, after), compared.findings)];
  const afterNodes = new Map(afterModel.nodes.map((n) => [n.id, n]));
  const beforeNodes = new Map(beforeModel.nodes.map((n) => [n.id, n]));
  const nodes = unionModel.nodes
    .filter((n) => afterNodes.has(n.id) || beforeNodes.has(n.id))
    .map((n) => annotate(afterNodes.get(n.id), beforeNodes.get(n.id), nodeSignature));
  const views = Object.fromEntries(
    Object.entries(unionModel.views).map(([name, view]) => [name, diffView(view, afterModel.views[name], beforeModel.views[name])]),
  );
  const edges = Object.values(views).flatMap((v) => v.edges);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const resources = views.index.nodes.map((id) => nodeById.get(id)).filter(Boolean);
  return {
    ...afterModel,
    meta: {
      ...afterModel.meta,
      diff: {
        edges: countByStatus(edges),
        nodes: countByStatus(resources),
        ...(findings ? { findings: { added: compared.findings.filter((x) => x.diff === DIFF_STATUS.added).length, removed: compared.resolved.length }, resolvedFindings: compared.resolved } : {}),
      },
    },
    nodes,
    views: { ...views, index: withDiffFacet(views.index, nodeById) },
  };
}
