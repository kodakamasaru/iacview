import { actionLabel } from '../../../labels.mjs';
import { PRESET } from '../../../schema.mjs';
import { edge, mergeEdges } from '../../edges.mjs';
import { broadGrants, unclearGrants } from './grants.mjs';
import { scopeNodeId, unknownScopeId } from '../../nodes/ids.mjs';

const fromRelation = (r) => ({ source: r.from, target: r.to, basis: r.basis, rule: r.rule, via: [r.id], evidence: r.evidence });

export function buildPermissionView(f, nodeIds) {
  const bindings = f.relations('runs-as').map((r) => edge({ ...fromRelation(r), kind: 'runs-as', labels: [r.detail.as] }));
  const permissions = f
    .relations('grant')
    .filter((r) => nodeIds.has(r.to) || PRESET.matches(r.to))
    .map((r) => {
      const preset = PRESET.matches(r.to);
      const { actions } = r.detail;
      return edge({
        ...fromRelation(r),
        kind: preset ? 'preset' : 'allow',
        labels: [preset ? '定義済みの権限' : actions.length ? actionLabel(actions) : '（actions 不明）'],
        actions,
      });
    });
  const resourcePolicyEdges = f
    .relations('resource-policy')
    .map((r) => edge({ ...fromRelation(r), kind: 'resource-policy', labels: [actionLabel(r.detail.actions)], actions: r.detail.actions }));
  const scopeEdge = (kind, targetOf) => (g) => edge({ source: g.role, target: targetOf(g.service), kind, labels: [g.label], basis: g.basis, rule: g.rule, via: g.via, evidence: g.evidence, actions: g.actions });
  const broad = broadGrants(f).map(scopeEdge('allow-broad', scopeNodeId));
  const unclear = unclearGrants(f).map(scopeEdge('allow-unclear', unknownScopeId));
  const edges = mergeEdges([...bindings, ...permissions, ...resourcePolicyEdges, ...broad, ...unclear]);
  return {
    nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))],
    parents: {},
    edges,
  };
}
