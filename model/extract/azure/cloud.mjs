// 抽出（Azure）: 中間形を Azure の実体として解釈し、正本の関係を作る。形は clouds.mjs の説明どおり。
import { subnetRanges } from '../subnet-ranges.mjs';
import { denyBlockedPaths } from '../egress.mjs';
import { resourcesOfType } from '../plan.mjs';
import { EXTRACT_RULES, relation } from '../relation.mjs';
import { referenceFlows, tableFlows } from '../links.mjs';
import { CONNECTIONS } from './services.mjs';
import { displayName, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, readsType, roleOf } from './catalog.mjs';
import { asgsOf, normalizeNsgEgress, normalizeNsgRules, nsgsOf, subnetCidrs, subnetsOf, SUBNET, vnetOfSubnet, vnetsOf, wholeUnreadNsgs } from './network.mjs';
import { identityBindings, roleGrants, withAzureFacts } from './identity.mjs';
import { exposureOf } from './exposure.mjs';
import { wiringFlows } from './wiring.mjs';
import { settingsOf } from './settings.mjs';
import { ALL_PROTOCOLS, ANY_TARGET, CIDR } from '../../schema.mjs';

// ノードでなくても、置き場所を決めるのに使うので正本に残す種類
const STRUCTURAL_TYPES = new Set(['azurerm_subnet', 'azurerm_network_security_group', 'azurerm_application_security_group']);

// ---------- 置き場所・NSG ----------

function placementRelations(index, nodes) {
  const placed = (type, r, to) => relation({ type, from: r.address, to, evidence: [{ address: r.address }] });
  const subnetsInVnet = resourcesOfType(index, SUBNET).flatMap((s) => vnetOfSubnet(s, index).map((vnet) => placed('in-network', s, vnet)));
  const inVnet = nodes.flatMap((r) => vnetsOf(r, index).filter((vnet) => vnet !== r.address).map((vnet) => placed('in-network', r, vnet)));
  const inSubnet = nodes.flatMap((r) => subnetsOf(r, index).map((s) => placed('in-subnet', r, s)));
  const inFirewall = nodes.flatMap((r) => [...new Set([...nsgsOf(r, index), ...asgsOf(r, index)])].map((nsg) => placed('in-firewall', r, nsg)));
  return [...subnetsInVnet, ...inVnet, ...inSubnet, ...inFirewall];
}

/** 宛先を ASG で絞った規則は、ASG の実体だけに効く。送信元は ASG か CIDR */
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

/** 受信、送信と、それらから決まる届かない組。置き場所は届かない組を決めるのに使うが、関係は別に出す */
function firewallWithEgress(index, nodes) {
  const firewall = [...firewallRelations(index), ...egressRelations(index)];
  const placement = placementRelations(index, nodes);
  return [...firewall, ...denyBlockedPaths([...firewall, ...placement], subnetRanges(placement, (subnet) => subnetCidrs(index.get(subnet))))];
}

/** 宛先は CIDR か ASG。送信元を ASG で絞った規則は、その実体だけに効く */
function egressRelations(index) {
  const unread = (nsg, address, key) => relation({ type: 'firewall-egress', from: nsg, to: ANY_TARGET, detail: { rule: key, ports: { protocol: ALL_PROTOCOLS }, unread: true }, evidence: [{ address }], key });
  const rules = normalizeNsgEgress(index).flatMap((rule) => {
    const common = { type: 'firewall-egress', from: rule.nsg, evidence: [{ address: rule.address }] };
    const detail = { rule: rule.key, access: rule.access === 'Deny' ? 'deny' : 'allow', priority: rule.priority, ...(rule.sourceAsgs.length ? { sources: rule.sourceAsgs } : {}), ...(rule.sourceCidrs ? { sourceCidrs: rule.sourceCidrs } : {}) };
    const read = rule.ports.flatMap((ports, n) => [
      ...rule.destinations.map((cidr) => relation({ ...common, to: CIDR.of(cidr), detail: { ...detail, ports, cidr, wide: rule.wide, ...(rule.outside ? { outside: true } : {}) }, key: `${rule.key}:${n}` })),
      ...rule.targetAsgs.map((asg) => relation({ ...common, to: asg, detail: { ...detail, ports, wide: false }, key: `${rule.key}:${n}` })),
    ]);
    return rule.unread ? [...read, unread(rule.nsg, rule.address, rule.key)] : read;
  });
  return [...rules, ...wholeUnreadNsgs(index).map((nsg) => unread(nsg, nsg, `${nsg}#unread`))];
}

// ---------- 権限 ----------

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

// ---------- データの流れ ----------

// 線にしない相手。置き場所と権限は別の関係で表す
const NOT_LINKED = new Set(['network', 'subnet', 'identity']);

/** 表と部品経由の配線があれば、同じ 2 つを結ぶ「参照」の線は描かない */
function flowRelations(index, nodes) {
  const isTarget = (address) => isNodeResource(index.get(address)) && !NOT_LINKED.has(roleOf(index.get(address)));
  const known = [...tableFlows(CONNECTIONS, index, isTarget), ...wiringFlows(index, nodes, isTarget)];
  const pairs = new Set(known.flatMap((r) => [`${r.from}|${r.to}`, `${r.to}|${r.from}`]));
  return [...known, ...referenceFlows(nodes, index, isTarget).filter((r) => !pairs.has(`${r.from}|${r.to}`))];
}

/** 種類の中の区別。図の見せ方が変わるもの */
const variantOf = () => undefined;

/** 導出で使う値だけを、クラウドによらない名前で残す（名前・CIDR・ゾーン・層のタグ・表示名のタグ） */
function factValues(v) {
  const zone = v.zone ?? v.zones?.[0];
  const picked = { name: v.name, cidr: v.address_prefixes?.[0] ?? v.address_space?.[0], zone, label: v.tags?.Name };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined && x !== null));
}

/** "Japan East" と japaneast は同じ。global はどのリージョンにも属さない */
function normalizeLocation(location) {
  const name = typeof location === 'string' ? location.toLowerCase().replaceAll(' ', '') : null;
  return name && name !== 'global' ? name : null;
}

const resourceRegion = (r) => normalizeLocation(r.location);

/** 主リージョン。リソースの場所のうち最も多いもの */
function regionOf(plan, index) {
  const names = [...index.values()].filter(isNodeResource).map(resourceRegion).filter(Boolean);
  const counts = Map.groupBy(names, (name) => name);
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? 'リージョン不明';
}

/** provider のサブスクリプション。定数か変数の値。読めなければ alias で区別し、どちらも無ければ null */
function providerSubscription(plan, providerKey) {
  const provider = plan.configuration?.provider_config?.[providerKey];
  const expr = provider?.expressions?.subscription_id;
  const fromVars = (expr?.references ?? []).filter((r) => r.startsWith('var.')).map((r) => plan.variables?.[r.slice(4)]?.value);
  return [expr?.constant_value, ...fromVars].find((v) => typeof v === 'string') ?? provider?.alias ?? null;
}

/** Azure AD はサブスクリプションに属さないので、既定の azurerm のサブスクリプションの枠に置く */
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
  exposure: ({ index, nodes }) => exposureOf(nodes, index),
  settings: (r) => settingsOf(r),
});
