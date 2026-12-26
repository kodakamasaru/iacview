import { INTERNET_ID } from '../../schema.mjs';
import { edge, mergeEdges } from '../edges.mjs';

export function buildDeployView(f, data, shownIds) {
  const isDelivery = (id) => f.roleOf(id) === 'delivery';
  const repos = new Set(f.relations('uses-image').map((r) => r.to));
  const dependencies = data.edges.filter((e) => e.source !== INTERNET_ID && (isDelivery(e.source) || (isDelivery(e.target) && !repos.has(e.target))));
  const artifact = (r, label) => edge({ source: r.to, target: r.from, kind: 'deploy', labels: [label], basis: r.basis, via: [r.id], evidence: r.evidence });
  const artifacts = mergeEdges([...f.relations('uses-image').map((r) => artifact(r, 'イメージ')), ...f.relations('uses-task-definition').map((r) => artifact(r, 'タスク定義'))]);
  const edges = [...dependencies, ...artifacts].filter((e) => shownIds.has(e.source) && shownIds.has(e.target));
  return { nodes: [...new Set([...[...shownIds].filter(isDelivery), ...edges.flatMap((e) => [e.source, e.target])])], parents: {}, edges };
}
