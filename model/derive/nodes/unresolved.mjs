import { pairKey } from '../edges.mjs';
import { broadGrants, unknownPresets } from '../views/permission/grants.mjs';

const UNRESOLVED_TEXT = Object.freeze({
  network: '通信許可なし',
  broad: '全リソース許可',
  preset: '定義済みの権限',
  'no-role': 'ロールなし',
  none: '許可なし',
});

function reasonOf(f, compute, target, grantsOf) {
  if (f.resource(target)?.networkOnly) return { reason: 'network' };
  const roles = f.out('runs-as', compute).map((r) => r.to);
  if (roles.length === 0) return { reason: 'no-role' };
  const service = f.resource(target)?.service;
  const grant = roles.flatMap(grantsOf).find((g) => g.service === '*' || g.service === service);
  if (grant) return { reason: 'broad', detail: grant.label };
  const presets = roles.flatMap((role) => unknownPresets(f, role));
  if (presets.length) return { reason: 'preset', detail: presets.join(', ') };
  return { reason: 'none' };
}

export function unresolvedReferences(f, nodeIds, dependencyEdges) {
  const drawn = new Set(dependencyEdges.map((e) => pairKey(e.source, e.target)));
  const grants = Map.groupBy(broadGrants(f), (g) => g.role);
  const grantsOf = (role) => grants.get(role) ?? [];
  const rows = f
    .relations('references')
    .filter((r) => nodeIds.has(r.to) && !drawn.has(pairKey(r.from, r.to)))
    .map((r) => {
      const { reason, detail } = reasonOf(f, r.from, r.to, grantsOf);
      return { compute: r.from, target: r.to, reason, text: UNRESOLVED_TEXT[reason], ...(detail ? { detail } : {}) };
    });
  return new Map([...Map.groupBy(rows, (row) => row.compute).entries()].map(([compute, list]) => [compute, list.map(({ compute: _, ...row }) => row)]));
}
