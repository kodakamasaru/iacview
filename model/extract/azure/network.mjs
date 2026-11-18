// 抽出（NW）: どのサブネットに置かれ、どの NSG を通るかを事実として読む。
// VM は NIC を経由してサブネットと NSG に結び付く。NSG はサブネットと NIC の両方に付けられる。
import { allRefsOf, exprAt, referencing, refsOfType, resourcesOfType, sameStack, valueAt } from '../plan.mjs';
import { idPointsAt, pointsAt } from './resource-id.mjs';
import { ALL_PROTOCOLS, isAllPorts } from '../../schema.mjs';

export const SUBNET = 'azurerm_subnet';
export const VNET = 'azurerm_virtual_network';
export const NIC = 'azurerm_network_interface';
export const NSG = 'azurerm_network_security_group';
const ASG = 'azurerm_application_security_group';

// 通信を許可するサブネットの一覧で、置き場所ではない属性
const NOT_PLACEMENT = new Set(['network_rules', 'network_acls', 'network_rule_set', 'network_rulesets', 'virtual_network_rule', 'virtual_network_subnet_ids']);
// 別のリソースで本体とサブネットを結ぶ関連付け
const SUBNET_ATTACHMENTS = ['azurerm_app_service_virtual_network_swift_connection', 'azurerm_subnet_nat_gateway_association', 'azurerm_application_load_balancer_subnet_association'];

/** 置き場所の属性の下にある、指定の種類の参照 */
function placementRefs(resource, index, type) {
  const exprs = Object.entries(resource.expressions ?? {}).filter(([attr]) => !NOT_PLACEMENT.has(attr)).map(([, expr]) => expr);
  return [...new Set(exprs.flatMap((expr) => allRefsOf(expr, index)))].filter((a) => index.get(a).type === type);
}

export const nicsOf = (resource, index) => placementRefs(resource, index, NIC);

/** 名前で書かれた親を、同じリソースグループの同じ名前のリソースに解決する */
function byName(resource, attr, index, type) {
  const refs = refsOfType(resource.expressions?.[attr], index, type);
  if (refs.length) return refs;
  return resourcesOfType(index, type).filter((p) => sameStack(p, resource) && p.values.name === resource.values[attr] && p.values.resource_group_name === resource.values.resource_group_name).map((p) => p.address);
}

export const vnetOfSubnet = (subnet, index) => byName(subnet, 'virtual_network_name', index, VNET);

export function subnetsOf(resource, index) {
  const viaNics = nicsOf(resource, index).flatMap((nic) => placementRefs(index.get(nic), index, SUBNET));
  const viaAttachments = SUBNET_ATTACHMENTS.flatMap((type) => referencing(index, resource.address, type)).flatMap((a) => refsOfType(a.expressions.subnet_id, index, SUBNET));
  return [...new Set([...placementRefs(resource, index, SUBNET), ...viaNics, ...viaAttachments])];
}

/** VNet を直接指す参照。インラインのサブネットを指す NIC は、VNet までしか読めない */
export function vnetsOf(resource, index) {
  const viaNics = nicsOf(resource, index).flatMap((nic) => placementRefs(index.get(nic), index, VNET));
  return [...new Set([...placementRefs(resource, index, VNET), ...viaNics])];
}

const allNsgs = (index) => [...resourcesOfType(index, NSG), ...resourcesOfType(index, NSG, 'data')];

/**
 * 属性が指す NSG。[] は NSG なし、null は特定できない
 * @param {boolean} required 値が必ず入る属性か（関連付けとデータソース）。入っていなければ特定できない
 */
function nsgAt(holder, path, index, required) {
  const expr = exprAt(holder.expressions, path);
  const refs = refsOfType(expr, index, NSG);
  if (refs.length) return refs;
  const value = valueAt(holder, path);
  if (value === '') return [];
  if (typeof value !== 'string') return required || expr?.references ? null : [];
  const found = allNsgs(index).filter((nsg) => idPointsAt(value, nsg) === true).map((nsg) => nsg.address);
  return found.length ? found : null;
}

/** 別のリソースの関連付けで target に付いた NSG。相手が読めない関連付けと、作られるか読めない関連付けは、付いているとも無いとも言えない */
function associatedNsgs(target, type, attr, index) {
  return resourcesOfType(index, type).flatMap((association) => {
    const applies = pointsAt(association, attr, target, index);
    if (applies === false) return [];
    return [applies === null || association.conditional ? null : nsgAt(association, 'network_security_group_id', index, true)];
  });
}

/** NIC に付いた NSG（直接の属性は古いプロバイダの書き方） */
const nicNsgs = (nic, index) => [...associatedNsgs(nic, 'azurerm_network_interface_security_group_association', 'network_interface_id', index), nsgAt(nic, 'network_security_group_id', index, false)];

/** 本体の必須の属性が値にも未確定にも無いサブネットは、NSG も読めない */
const isBodyUnread = (subnet) => subnet.mode === 'managed' && !['address_prefixes', 'address_prefix'].some((attr) => attr in subnet.values || attr in subnet.unknown);

/** サブネットに付いた NSG。データソースのサブネットは関連付けのリソースが無く、属性で読む */
function subnetNsgs(subnet, index) {
  const associated = associatedNsgs(subnet, 'azurerm_subnet_network_security_group_association', 'subnet_id', index);
  return [...associated, nsgAt(subnet, 'network_security_group_id', index, subnet.mode === 'data'), ...(isBodyUnread(subnet) ? [null] : [])];
}

/** スケールセットの NIC はブロックで書かれ、NSG も中の属性 */
const blockCount = (resource) => (Array.isArray(resource.values.network_interface) ? resource.values.network_interface.length : 0);
const blockNsgs = (resource, i, index) => nsgAt(resource, `network_interface.${i}.network_security_group_id`, index, false);

/** 1 段の状態。none は NSG なしで全部通し、read は nsgs の規則で決まり、unread はどちらとも言えない */
function levelOf(found, unreadRules) {
  const nsgs = [...new Set(found.filter(Boolean).flat())];
  const unread = found.includes(null) || nsgs.some((a) => unreadRules.has(a));
  return { state: unread ? 'unread' : nsgs.length ? 'read' : 'none', nsgs };
}

/**
 * 1 つの NIC を通る NSG。Azure ではサブネットと NIC の両方の許可が要るので、段ごとに返す
 * @param {Array<string[]|null>} nicFound NIC に付いた NSG
 * @param {string[]} subnets この NIC のサブネット
 * @returns {{ nic: { state: 'none'|'read'|'unread', nsgs: string[] }, subnet: { state: 'none'|'read'|'unread', nsgs: string[] } }}
 */
function levelsOf(nicFound, subnets, index, unreadRules) {
  return {
    nic: levelOf(nicFound, unreadRules),
    subnet: levelOf(subnets.length ? subnets.flatMap((a) => subnetNsgs(index.get(a), index)) : [null], unreadRules),
  };
}

/** NIC を通る NSG。@param {Set<string>} unreadRules 規則を読めなかった NSG */
export const nicNsgLevels = (nic, index, unreadRules) => levelsOf(nicNsgs(nic, index), placementRefs(nic, index, SUBNET), index, unreadRules);

/** スケールセットの i 番目の NIC のブロックを通る NSG。dynamic のブロックは参照が先頭のブロックにまとまる */
export function blockNsgLevels(resource, i, index, unreadRules) {
  const refs = allRefsOf(exprAt(resource.expressions, `network_interface.${i}`), index);
  const ofType = (type) => refs.filter((a) => index.get(a).type === type);
  return levelsOf([ofType(NSG), blockNsgs(resource, i, index)], ofType(SUBNET), index, unreadRules);
}

/** サブネットの範囲 */
export const subnetCidrs = (subnet) => listed(subnet?.values.address_prefix, subnet?.values.address_prefixes);

/** リソースが通る NSG のすべて */
export function nsgsOf(resource, index) {
  const nicFound = nicsOf(resource, index).flatMap((a) => nicNsgs(index.get(a), index));
  const blocks = Array.from({ length: blockCount(resource) }, (_, i) => blockNsgs(resource, i, index));
  const subnets = subnetsOf(resource, index).flatMap((a) => subnetNsgs(index.get(a), index));
  return [...new Set([...nicFound, placementRefs(resource, index, NSG), ...blocks, ...subnets].filter(Boolean).flat())];
}

/** アプリケーションセキュリティグループ。NSG の規則の送信元と宛先に使う、実体のまとまり */
export function asgsOf(resource, index) {
  const viaNics = nicsOf(resource, index).flatMap((nic) => referencing(index, nic, 'azurerm_network_interface_application_security_group_association'))
    .flatMap((a) => refsOfType(a.expressions.application_security_group_id, index, ASG));
  return [...new Set([...placementRefs(resource, index, ASG), ...viaNics])];
}

const EVERYWHERE_SOURCE = new Set(['*', 'Any', 'any', 'Internet', 'internet', '0.0.0.0/0', '::/0']);
const ALL_PORTS = Object.freeze({ from: 0, to: 65535 });

/** Internet・*・0.0.0.0/0 は同じ意味なので、1 つの CIDR にそろえる */
const sourceCidr = (source) => (EVERYWHERE_SOURCE.has(source) ? '0.0.0.0/0' : source);

// 宛先の Internet は VNet の外だけを指す。すべての宛先とは別のもの
const INTERNET = 'Internet';
const EVERYWHERE_DESTINATION = new Set(['*', 'Any', 'any', '0.0.0.0/0', '::/0']);
const destinationCidr = (destination) => (EVERYWHERE_DESTINATION.has(destination) ? '0.0.0.0/0' : destination.toLowerCase() === INTERNET.toLowerCase() ? INTERNET : destination);

function portRange(text) {
  if (text === '*') return ALL_PORTS;
  const [from, to = from] = String(text).split('-').map(Number);
  return { from, to };
}

const protocolOf = (protocol) => (protocol === '*' ? ALL_PROTOCOLS : String(protocol).toLowerCase());

const listed = (one, many) => [one, ...(many ?? [])].filter((x) => typeof x === 'string' && x !== '');

// 受信の許可を決める属性。どれかが未確定なら、規則を読めない
const RULE_ATTRS = ['access', 'direction', 'priority', 'protocol', 'source_address_prefix', 'source_address_prefixes', 'destination_port_range', 'destination_port_ranges'];

// 送信の許可を決める属性
const EGRESS_ATTRS = ['access', 'direction', 'priority', 'protocol', 'source_address_prefix', 'source_address_prefixes', 'destination_address_prefix', 'destination_address_prefixes', 'destination_port_range', 'destination_port_ranges'];

const hasUnknown = (mask) => mask === true || (Array.isArray(mask) && mask.some(hasUnknown));

/** ASG の ID を書いたのに plan の ASG に解決できない */
const asgLost = (written, resolved) => (written?.length ?? 0) > 0 && resolved.length === 0;

/** 属性の名前は、NSG の中のブロックと独立した規則で同じ。unknown はこの規則の after_unknown */
function ruleOf(v, { nsg, address, key, asgs, unknown, attached = true, conditional = false }) {
  return {
    nsg,
    address,
    key,
    attached,
    access: v.access,
    direction: v.direction,
    priority: v.priority,
    cidrs: listed(v.source_address_prefix, v.source_address_prefixes).map(sourceCidr),
    destinations: listed(v.destination_address_prefix, v.destination_address_prefixes).map(destinationCidr),
    egressUnread: unknown === true || conditional || EGRESS_ATTRS.some((attr) => hasUnknown(unknown?.[attr])) || asgLost(v.source_application_security_group_ids, asgs.source) || asgLost(v.destination_application_security_group_ids, asgs.target),
    ports: listed(v.destination_port_range, v.destination_port_ranges).map((text) => ({ protocol: protocolOf(v.protocol), ...portRange(text) })),
    sourceAsgs: asgs.source,
    targetAsgs: asgs.target,
    unread: unknown === true || conditional || (v.direction !== 'Outbound' && RULE_ATTRS.some((attr) => hasUnknown(unknown?.[attr]))),
  };
}

function inlineRules(index) {
  return allNsgs(index).flatMap((nsg) =>
    (Array.isArray(nsg.values.security_rule) ? nsg.values.security_rule : []).map((rule, i) => {
      const v = rule ?? {};
      const referenced = refsOfType(nsg.expressions.security_rule, index, ASG);
      const asgs = { source: v.source_application_security_group_ids?.length ? referenced : [], target: v.destination_application_security_group_ids?.length ? referenced : [] };
      return ruleOf(v, { nsg: nsg.address, address: nsg.address, key: `${nsg.address}#${v.name ?? i}`, asgs, unknown: nsg.unknown.security_rule?.[i] });
    }),
  );
}

/** 別のリソースの規則。どの NSG のものか読めなければ、その NSG に付いているかもしれない規則として残す */
function separateRules(index) {
  return resourcesOfType(index, 'azurerm_network_security_rule').flatMap((r) =>
    allNsgs(index).flatMap((nsg) => {
      const attached = pointsAt(r, 'network_security_group_name', nsg, index);
      if (attached === false) return [];
      return [ruleOf(r.values, {
        nsg: nsg.address,
        address: r.address,
        key: r.address,
        attached: attached === true,
        conditional: r.conditional,
        asgs: {
          source: refsOfType(r.expressions.source_application_security_group_ids, index, ASG),
          target: refsOfType(r.expressions.destination_application_security_group_ids, index, ASG),
        },
        unknown: r.unknown,
      })];
    }),
  );
}

const allRules = (index) => [...inlineRules(index), ...separateRules(index)];

const covers = (outer, inner) => (isAllPorts(outer) || outer.protocol === inner.protocol) && outer.from <= inner.from && inner.to <= outer.to;

/** 優先度の高い（番号の小さい）拒否の規則に全部覆われたポートは、許可として数えない */
function effectivePorts(rule, rules) {
  const denies = rules.filter((d) => d.nsg === rule.nsg && d.access === 'Deny' && d.direction === 'Inbound' && d.priority < rule.priority && d.cidrs.includes('0.0.0.0/0'));
  return rule.ports.filter((port) => !denies.some((d) => d.ports.some((p) => covers(p, port))));
}

/** NSG の受信の許可を、{ key, NSG, 送信元, ポート } の形にそろえる（key はルールとポートごとに一意） */
export function normalizeNsgRules(index) {
  const rules = allRules(index).filter((rule) => rule.attached);
  return rules
    .filter((r) => r.access === 'Allow' && r.direction === 'Inbound')
    .flatMap((r) => effectivePorts(r, rules).map((ports, i) => ({ ...r, ports, key: `${r.key}:${i}` })));
}

// 同じ VNet の中の通信も止める宛先と、VNet の中のどの実体にも当たる送信元
const WIDE_DESTINATIONS = new Set(['0.0.0.0/0', '::/0', 'VirtualNetwork']);
const WIDE_SOURCES = new Set(['0.0.0.0/0', '::/0', 'VirtualNetwork']);

/**
 * NSG の送信の規則。Azure は既定で送信を通すので、拒否だけが届かない理由になる。
 * 向きの読めない規則と、付け先の読めない規則も、読めない規則として残す。
 * wide は宛先が VNet の中のすべて。sourceCidrs は送信元を CIDR で絞った範囲
 */
export function normalizeNsgEgress(index) {
  return allRules(index)
    .filter((r) => r.direction === 'Outbound' || (r.egressUnread && r.direction !== 'Inbound'))
    .map((r) => ({
      ...r,
      wide: r.destinations.some((d) => WIDE_DESTINATIONS.has(d)),
      sourceCidrs: r.sourceAsgs.length > 0 || r.cidrs.length === 0 || r.cidrs.some((c) => WIDE_SOURCES.has(c)) ? undefined : r.cidrs,
      outside: r.destinations.length > 0 && r.destinations.every((d) => d === INTERNET),
      unread: r.egressUnread || !r.attached,
    }));
}

/**
 * 規則を読めなかった NSG。値が未確定か、作られるか読めない規則か、plan の外の NSG で規則が値に無いもの。中に書いた規則でも、別のリソースの規則でも同じ。
 * security_rule はプロバイダが computed にしているので、書かれていないと plan では未確定になる。そのときの規則は別のリソースの分だけ
 */
export function unreadNsgs(index) {
  return new Set([...wholeUnreadNsgs(index), ...allRules(index).filter((rule) => rule.unread || !rule.attached).map((rule) => rule.nsg)]);
}

/** 規則の全体が読めない NSG */
export const wholeUnreadNsgs = (index) => allNsgs(index).filter((nsg) => (nsg.unknown.security_rule === true && 'security_rule' in nsg.expressions) || nsg.conditional || (nsg.mode === 'data' && !Array.isArray(nsg.values.security_rule))).map((nsg) => nsg.address);
