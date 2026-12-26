import { subnetRanges } from '../../../model/extract/network/subnet-ranges.mjs';
import { denyBlockedPaths, egressRule, unreadEgressRule } from '../../../model/extract/network/egress.mjs';
import { resourcesOfType } from '../../../model/extract/plan/plan.mjs';
import { EXTRACT_RULES, relation } from '../../../model/extract/relations/relation.mjs';
import { namedFlows, referenceFlows, tableFlows } from '../../../model/extract/relations/links.mjs';
import { ATTRIBUTE_FLOWS, CONNECTIONS } from './types/services.mjs';
import { displayName, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, readsType, roleOf } from './types/catalog.mjs';
import { asgsOf, normalizeNsgEgress, normalizeNsgRules, nsgsOf, subnetCidrs, subnetsOf, SUBNET, vnetOfSubnet, vnetsOf, wholeUnreadNsgs } from './network/network.mjs';
import { identityBindings, roleGrants, withAzureFacts } from './permissions/identity.mjs';
import { exposureOf } from './network/exposure.mjs';
import { wiringFlows } from './connections/wiring.mjs';
import { settingsOf } from './types/settings.mjs';
import { CIDR } from '../../../model/schema.mjs';

const STRUCTURAL_TYPES = new Set(['azurerm_subnet', 'azurerm_network_security_group', 'azurerm_application_security_group']);

function placementRelations(index, nodes) {
  const placed = (type, r, to) => relation({ type, from: r.address, to, evidence: [{ address: r.address }] });
  const subnetsInVnet = resourcesOfType(index, SUBNET).flatMap((s) => vnetOfSubnet(s, index).map((vnet) => placed('in-network', s, vnet)));
  const inVnet = nodes.flatMap((r) => vnetsOf(r, index).filter((vnet) => vnet !== r.address).map((vnet) => placed('in-network', r, vnet)));
  const inSubnet = nodes.flatMap((r) => subnetsOf(r, index).map((s) => placed('in-subnet', r, s)));
  const inFirewall = nodes.flatMap((r) => [...new Set([...nsgsOf(r, index), ...asgsOf(r, index)])].map((nsg) => placed('in-firewall', r, nsg)));
  return [...subnetsInVnet, ...inVnet, ...inSubnet, ...inFirewall];
}

function firewallRelations(index) {
  return normalizeNsgRules(index).flatMap((rule) =>
    (rule.targetAsgs.length ? rule.targetAsgs : [rule.nsg]).flatMap((to) => {
      const common = { type: 'firewall-allow', to, evidence: [{ address: rule.address }], key: rule.key };
      return [
        ...rule.sourceAsgs.map((asg) => relation({ ...common, from: asg, detail: { rule: rule.key, ports: rule.ports } })),
        ...rule.cidrs.map((cidr) => relation({ ...common, from: CIDR.of(cidr), detail: { rule: rule.key, ports: rule.ports, cidr } })),
      ];
    }),
  );
}

function firewallWithEgress(index, nodes) {
  const firewall = [...firewallRelations(index), ...egressRelations(index)];
  const placement = placementRelations(index, nodes);
  return [...firewall, ...denyBlockedPaths([...firewall, ...placement], subnetRanges(placement, (subnet) => subnetCidrs(index.get(subnet))))];
}

function egressRelations(index) {
  const unread = (nsg, address, key) => unreadEgressRule({ ruleSet: nsg, rule: key, evidence: [{ address }], key });
  const rules = normalizeNsgEgress(index).flatMap((rule) => {
    const common = { ruleSet: rule.nsg, rule: rule.key, access: rule.access === 'Deny' ? 'deny' : 'allow', priority: rule.priority, sources: rule.sourceAsgs, sourceCidrs: rule.sourceCidrs, evidence: [{ address: rule.address }] };
    const read = rule.ports.flatMap((ports, n) => [
      ...rule.destinations.map((cidr) => egressRule({ ...common, to: CIDR.of(cidr), ports, cidr, wide: rule.wide, outsideOnly: rule.outside, key: `${rule.key}:${n}` })),
      ...rule.targetAsgs.map((asg) => egressRule({ ...common, to: asg, ports, wide: false, key: `${rule.key}:${n}` })),
    ]);
    return rule.unread ? [...read, unread(rule.nsg, rule.address, rule.key)] : read;
  });
  return [...rules, ...wholeUnreadNsgs(index).map((nsg) => unread(nsg, nsg, `${nsg}#unread`))];
}

function permissionRelations(index, nodes) {
  const bindings = identityBindings(nodes, index).map((b) => relation({ type: 'runs-as', from: b.compute, to: b.identity, detail: { as: b.as }, evidence: [{ text: b.as, address: b.compute }] }));
  const grants = roleGrants(index).map(({ principal, target, address, scope, actions, services, access, operation, operations, policy, known, inferred, conditional }) =>
    relation({
      type: 'grant',
      from: principal,
      to: target,
      basis: inferred ? 'inferred' : 'resolved',
      ...(inferred ? { rule: EXTRACT_RULES.nameWithoutOwner } : {}),
      detail: { scope, actions, services, ...(access ? { access } : {}), ...(operation ? { operation } : {}), ...(operations ? { operations } : {}), ...(policy ? { policy } : {}), operationsBasis: 'inferred', ...(known !== undefined ? { known } : {}), ...(conditional ? { conditional } : {}) },
      evidence: [{ text: '役割の割り当て', address }],
      key: address,
    }),
  );
  return [...bindings, ...grants];
}

const NOT_LINKED = new Set(['network', 'subnet', 'identity']);

function flowRelations(index, nodes) {
  const isTarget = (address) => isNodeResource(index.get(address)) && !NOT_LINKED.has(roleOf(index.get(address)));
  const wired = [...tableFlows(CONNECTIONS, index, isTarget), ...wiringFlows(index, nodes, isTarget)];
  const known = [...wired, ...namedFlows(ATTRIBUTE_FLOWS, nodes, index, isTarget, wired)];
  const pairs = new Set(known.flatMap((r) => [`${r.from}|${r.to}`, `${r.to}|${r.from}`]));
  return [...known, ...referenceFlows(nodes, index, isTarget).filter((r) => !pairs.has(`${r.from}|${r.to}`))];
}

const variantOf = () => undefined;

function factValues(v) {
  const zone = v.zone ?? v.zones?.[0];
  const picked = { name: v.name, cidr: v.address_prefixes?.[0] ?? v.address_space?.[0], zone, label: v.tags?.Name };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined && x !== null));
}

function normalizeLocation(location) {
  const name = typeof location === 'string' ? location.toLowerCase().replaceAll(' ', '') : null;
  return name && name !== 'global' ? name : null;
}

const resourceRegion = (r) => normalizeLocation(r.location);

function regionOf(plan, index) {
  const names = [...index.values()].filter(isNodeResource).map(resourceRegion).filter(Boolean);
  const counts = Map.groupBy(names, (name) => name);
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? 'リージョン不明';
}

function providerSubscription(plan, providerKey) {
  const provider = plan.configuration?.provider_config?.[providerKey];
  const expr = provider?.expressions?.subscription_id;
  const fromVars = (expr?.references ?? []).filter((r) => r.startsWith('var.')).map((r) => plan.variables?.[r.slice(4)]?.value);
  return [expr?.constant_value, ...fromVars].find((v) => typeof v === 'string') ?? provider?.alias ?? null;
}

const subscriptionOf = (plan, providerKey) => providerSubscription(plan, providerKey?.startsWith('azuread') ? 'azurerm' : providerKey ?? 'azurerm');

function accountAliases(plan) {
  const providers = Object.entries(plan.configuration?.provider_config ?? {}).filter(([, p]) => p.name === 'azurerm');
  return Object.fromEntries(providers.map(([k, p]) => [providerSubscription(plan, k), p.alias]).filter(([account, alias]) => account && alias));
}

export const azureCloud = Object.freeze({
  owns: isSupportedType,
  reads: readsType,
  isNode: isNodeResource,
  role: roleOf,
  variant: variantOf,
  networkOnly: isNetworkOnly,
  offPath: isOffPath,
  displayName,
  service: () => null,
  factValues: (r) => factValues(r.values),
  structural: STRUCTURAL_TYPES,
  region: resourceRegion,
  account: subscriptionOf,
  primaryRegion: regionOf,
  accountAliases,
  prepare: withAzureFacts,
  context: () => null,
  relations: ({ index, nodes }) => [...placementRelations(index, nodes), ...firewallWithEgress(index, nodes), ...permissionRelations(index, nodes), ...flowRelations(index, nodes)],
  unreadIdentities: () => [],
  exposure: ({ index, nodes }) => exposureOf(nodes, index),
  settings: (r) => settingsOf(r),
});
