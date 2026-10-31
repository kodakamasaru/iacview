// 参照しているが、依存の線にならなかった相手（Terraform で参照しているのに、その相手への個別の許可が見つからない）。
// 図に線として足すと増えすぎるので、参照元のノードの詳細に理由付きで残す。
// 理由は正本の事実から決める（全リソース許可・範囲の分からない AWS 管理ポリシー・SG 許可なし・許可なし など）。
import { broadGrants, isKnownManagedPolicy } from '../facts/broadAccess.mjs';

// IAM ではなく、ネットワークで届くかどうかで使える相手（SG の許可が無ければ届かない）
const NETWORK_ONLY = new Set(['aws_db_instance', 'aws_rds_cluster', 'aws_db_proxy', 'aws_elasticache_replication_group', 'aws_elasticache_cluster', 'aws_lb']);

export const UNRESOLVED_TEXT = Object.freeze({
  network: 'SG 許可なし',
  broad: '全リソース許可',
  managed: 'AWS 管理ポリシー',
  'no-role': 'IAM ロールなし',
  none: '許可なし',
});

function reasonOf(f, compute, target, grantsOf) {
  const targetType = f.typeOf(target);
  if (NETWORK_ONLY.has(targetType)) return { reason: 'network' };
  const roles = f.out('assume', compute).map((r) => r.to);
  if (roles.length === 0) return { reason: 'no-role' };
  const service = f.resource(target)?.iamService;
  const grant = roles.flatMap(grantsOf).find((g) => g.service === '*' || g.service === service);
  if (grant) return { reason: 'broad', detail: grant.label };
  // 範囲の分からない管理ポリシーは、何を許可しているか言えないので、ポリシー名だけを事実として出す
  const managed = roles
    .flatMap((role) => f.out('managed-policy', role))
    .map((r) => r.to.replace(/^managed:/, ''))
    .filter((name) => !isKnownManagedPolicy(name));
  if (managed.length) return { reason: 'managed', detail: managed.join(', ') };
  return { reason: 'none' };
}

/**
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {Set<string>} nodeIds 図に出すリソース
 * @param {object[]} dependencyEdges 依存の線（すでに線になっている組は除く）
 * @returns {Map<string, Array<{ target: string, reason: string, text: string, detail?: string }>>} 参照元 → 相手と理由
 */
export function unresolvedReferences(f, nodeIds, dependencyEdges) {
  const pairOf = (a, b) => [a, b].sort().join('|');
  const drawn = new Set(dependencyEdges.map((e) => pairOf(e.source, e.target)));
  const grants = Map.groupBy(broadGrants(f), (g) => g.role);
  const grantsOf = (role) => grants.get(role) ?? [];
  const rows = f
    .relations('references')
    .filter((r) => nodeIds.has(r.to) && !drawn.has(pairOf(r.from, r.to)))
    .map((r) => {
      const { reason, detail } = reasonOf(f, r.from, r.to, grantsOf);
      return { compute: r.from, target: r.to, reason, text: UNRESOLVED_TEXT[reason], ...(detail ? { detail } : {}) };
    });
  return new Map([...Map.groupBy(rows, (row) => row.compute).entries()].map(([compute, list]) => [compute, list.map(({ compute: _, ...row }) => row)]));
}
