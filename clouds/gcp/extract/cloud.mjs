import { relation } from '../../../model/extract/relations/relation.mjs';
import { namedFlows, referenceFlows, tableFlows } from '../../../model/extract/relations/links.mjs';
import { displayName, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, readsType, roleOf, serviceOf, variantOf } from './types/catalog.mjs';
import { ATTRIBUTE_FLOWS, CONNECTIONS } from './types/services.mjs';
import { resourceRegion, primaryRegion, resourceProject, projectAliases } from './types/location.mjs';
import { withGcpLiteralRefs } from './connections/literals.mjs';
import { egressRelations, egressRules, firewallMembers, firewallRelations, firewallRules, hasFirewallPolicy, placementRelations } from './network/network.mjs';
import { subnetRanges } from '../../../model/extract/network/subnet-ranges.mjs';
import { denyBlockedPaths } from '../../../model/extract/network/egress.mjs';
import { listenerRelations, loadBalancerFlows } from './network/loadbalancer.mjs';
import { iamBindings, permissionRelations, refsUnderKey, runsAsRelations } from './permissions/iam.mjs';
import { exposureOf } from './network/exposure.mjs';
import { settingsOf } from './types/settings.mjs';

const STRUCTURAL_TYPES = new Set(['google_compute_network', 'google_compute_subnetwork', 'google_compute_firewall']);

const NOT_LINKED = new Set(['network', 'subnet', 'identity']);

function artifactRelations(nodes, index) {
  return nodes.flatMap((r) =>
    refsUnderKey(r.expressions, /^image$/, index)
      .filter((a) => index.get(a).type === 'google_artifact_registry_repository')
      .map((repo) => relation({ type: 'uses-image', from: r.address, to: repo, evidence: [{ text: 'コンテナイメージ', address: r.address }] })),
  );
}

function genericRelations(index, nodes, artifacts) {
  const isTarget = (address) => isNodeResource(index.get(address)) && !NOT_LINKED.has(roleOf(index.get(address)));
  const tabled = [...tableFlows(CONNECTIONS, index, isTarget), ...loadBalancerFlows(index, roleOf)];
  const wired = [...tabled, ...namedFlows(ATTRIBUTE_FLOWS, nodes, index, isTarget, [...tabled, ...artifacts])];
  const pairOf = (r) => [r.from, r.to].sort().join('|');
  const known = new Set([...wired, ...artifacts].map(pairOf));
  return [...wired, ...referenceFlows(nodes, index, isTarget).filter((r) => !known.has(pairOf(r)))];
}

function factValues(r) {
  const v = r.values;
  const picked = { name: v.name, cidr: v.ip_cidr_range, zone: v.zone };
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
      ...(hasFirewallPolicy(index) ? [] : denyBlockedPaths(firewall, rangesOf)),
      ...listenerRelations(index),
      ...runsAsRelations(nodes, index),
      ...permissionRelations(index, ctx.bindings),
      ...artifacts,
      ...genericRelations(index, nodes, artifacts),
    ];
  },
  exposure: exposureOf,
  unreadIdentities: () => [],
  settings: (r) => settingsOf(r),
});
