// 導出（権限視点）: 「誰が（どのロールで）何に対して何をできるか」を、正本の権限の関係から描く
import { actionLabel } from '../facts/labels.mjs';
import { PRESET } from '../schema.mjs';
import { edge, mergeEdges } from './edges.mjs';
import { broadGrants } from './grants.mjs';
import { scopeNodeId } from './ids.mjs';

const fromRelation = (r) => ({ source: r.from, target: r.to, basis: r.basis, rule: r.rule, via: [r.id], evidence: r.evidence });

/**
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {Set<string>} nodeIds 図に出すリソースのアドレス
 */
export function buildPermissionView(f, nodeIds) {
  const bindings = f.relations('runs-as').map((r) => edge({ ...fromRelation(r), kind: 'runs-as', labels: [r.detail.as] }));
  // 許可と定義済みの権限は、ロールに付いている順に並べる（正本でも同じ順に並んでいる）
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
