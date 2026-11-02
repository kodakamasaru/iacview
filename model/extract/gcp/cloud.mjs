// 抽出（GCP）: 中間形を GCP の実体として解釈し、正本の関係を作る。形は ../clouds.mjs。
import { relation } from '../relation.mjs';
import { referenceFlows, tableFlows } from '../links.mjs';
import { displayName, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, readsType, roleOf, serviceOf, variantOf } from './catalog.mjs';
import { CONNECTIONS } from './services.mjs';
import { resourceRegion, primaryRegion, resourceProject, projectAliases } from './location.mjs';
import { withGcpLiteralRefs } from './literals.mjs';
import { egressRelations, egressRules, firewallMembers, firewallRelations, firewallRules, hasFirewallPolicy, placementRelations } from './network.mjs';
import { subnetRanges } from '../cidr.mjs';
import { denyBlockedPaths } from '../egress.mjs';
import { listenerRelations, loadBalancerFlows } from './loadbalancer.mjs';
import { iamBindings, permissionRelations, refsUnderKey, runsAsRelations } from './iam.mjs';
import { exposureOf } from './exposure.mjs';
import { settingsOf } from './settings.mjs';

// ノードでなくても、置き場所を決めるのに使うので正本に残す種類
const STRUCTURAL_TYPES = new Set(['google_compute_network', 'google_compute_subnetwork', 'google_compute_firewall']);

// 線にしない相手。置き場所と権限は別の関係で表す
const NOT_LINKED = new Set(['network', 'subnet', 'identity']);

/** コンテナイメージの置き場所 */
function artifactRelations(nodes, index) {
  return nodes.flatMap((r) =>
    refsUnderKey(r.expressions, /^image$/, index)
      .filter((a) => index.get(a).type === 'google_artifact_registry_repository')
      .map((repo) => relation({ type: 'uses-image', from: r.address, to: repo, evidence: [{ text: 'コンテナイメージ', address: r.address }] })),
  );
}

/** 向きの決まった配線と、それ以外の書かれた参照。同じ組は配線を優先する */
function genericRelations(index, nodes, artifacts) {
  const isTarget = (address) => isNodeResource(index.get(address)) && !NOT_LINKED.has(roleOf(index.get(address)));
  const wired = [...tableFlows(CONNECTIONS, index, isTarget), ...loadBalancerFlows(index, roleOf)];
  const pairOf = (r) => [r.from, r.to].sort().join('|');
  const known = new Set([...wired, ...artifacts].map(pairOf));
  return [...wired, ...referenceFlows(nodes, index, isTarget).filter((r) => !known.has(pairOf(r)))];
}

/** 導出で使う値だけを、クラウドによらない名前で残す（名前・CIDR・ゾーン・層） */
function factValues(r) {
  const v = r.values;
  const picked = { name: v.name, cidr: v.ip_cidr_range, zone: v.zone, tier: r.type === 'google_compute_subnetwork' ? v.name : undefined };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined));
}

export const gcpCloud = Object.freeze({
  owns: isSupportedType,
  reads: readsType,
  isNode: isNodeResource,
  role: roleOf,
  variant: variantOf,
  networkOnly: isNetworkOnly,
  offPath: isOffPath,
  displayName,
  service: serviceOf,
  factValues,
  structural: STRUCTURAL_TYPES,
  region: resourceRegion,
  account: resourceProject,
  primaryRegion,
  accountAliases: projectAliases,
  prepare: withGcpLiteralRefs,
  context: (index) => ({ bindings: iamBindings(index), rules: firewallRules(index), members: firewallMembers([...index.values()].filter(isNodeResource), index) }),
  relations({ index, ctx, nodes }) {
    const artifacts = artifactRelations(nodes, index);
    const firewall = [...firewallRelations(ctx.rules, ctx.members), ...egressRelations(egressRules(index), ctx.members)];
    const placement = placementRelations(nodes, index);
    const rangesOf = subnetRanges(placement, (subnet) => [index.get(subnet)?.values.ip_cidr_range ?? [], ...(index.get(subnet)?.values.secondary_ip_range ?? []).map((r) => r?.ip_cidr_range)].flat());
    return [
      ...placement,
      ...firewall,
      // 階層のポリシーは送信も変えるので、ルールだけでは言い切らない
      ...(hasFirewallPolicy(index) ? [] : denyBlockedPaths(firewall, rangesOf)),
      ...listenerRelations(index),
      ...runsAsRelations(nodes, index),
      ...permissionRelations(index, ctx.bindings),
      ...artifacts,
      ...genericRelations(index, nodes, artifacts),
    ];
  },
  exposure: exposureOf,
  settings: (r) => settingsOf(r),
});
