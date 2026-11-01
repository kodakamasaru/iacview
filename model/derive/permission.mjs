// 導出（権限視点）: 「誰が（どのロールで）何に対して何をできるか」を、正本の IAM の関係から描く
import { edge, mergeEdges, actionLabel } from '../common.mjs';
import { broadGrants, scopeNodeId } from '../facts/broadAccess.mjs';

const fromRelation = (r) => ({ source: r.from, target: r.to, basis: r.basis, rule: r.rule, via: [r.id], evidence: r.evidence });

/**
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {Set<string>} nodeIds 図に出すリソースのアドレス
 */
export function buildPermissionView(f, nodeIds) {
  const bindings = f.relations('runs-as').map((r) => edge({ ...fromRelation(r), kind: 'assume', labels: [r.detail.as] }));
  // 許可とマネージドポリシーは、ロールに付いている順に並べる（正本でも同じ順に並んでいる）
  const permissions = [...f.relations('allow'), ...f.relations('managed-policy')]
    .sort((a, b) => f.order(a) - f.order(b))
    .filter((r) => nodeIds.has(r.to) || r.type === 'managed-policy')
    .map((r) => {
      const managed = r.type === 'managed-policy';
      const { actions } = r.detail;
      return edge({
        ...fromRelation(r),
        kind: managed ? 'managed' : 'allow',
        labels: [managed ? '管理ポリシー' : actions.length ? actionLabel(actions) : '（actions 不明）'],
        actions,
      });
    });
  const resourcePolicyEdges = f
    .relations('resource-policy')
    .map((r) => edge({ ...fromRelation(r), kind: 'resource-policy', labels: [actionLabel(r.detail.actions)], actions: r.detail.actions }));
  // 全リソース許可は、個々のリソースではなく「サービス全体」への太い線にする
  const broad = broadGrants(f).map((g) =>
    edge({ source: g.role, target: scopeNodeId(g.service), kind: 'allow-broad', labels: [g.label], basis: g.basis, rule: g.rule, via: g.via, evidence: g.evidence, actions: g.actions }),
  );
  const edges = mergeEdges([...bindings, ...permissions, ...resourcePolicyEdges, ...broad]);
  return {
    nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))],
    parents: {},
    edges,
  };
}
