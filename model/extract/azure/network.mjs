// 抽出（NW）: どのサブネットに置かれ、どの NSG を通るかを事実として読む。
// VM は NIC を経由してサブネットと NSG に結び付く。NSG はサブネットと NIC の両方に付けられる。
import { allRefsOf, referencing, refsOfType, resourcesOfType, sameStack } from '../plan.mjs';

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

const associated = (index, address, type) => referencing(index, address, type).flatMap((a) => refsOfType(a.expressions.network_security_group_id, index, NSG));

/** NIC に付いた NSG（直接の属性は古いプロバイダの書き方） */
function nicNsgs(nic, index) {
  return [...associated(index, nic, 'azurerm_network_interface_security_group_association'), ...refsOfType(index.get(nic).expressions.network_security_group_id, index, NSG)];
}

function subnetNsgs(subnet, index) {
  return [...associated(index, subnet, 'azurerm_subnet_network_security_group_association'), ...refsOfType(index.get(subnet).expressions.network_security_group_id, index, NSG)];
}

/**
 * 通信が通る NSG。Azure ではサブネットと NIC の両方の許可が要るので、分けて返す
 * @returns {{ nic: string[], subnet: string[] }}
 */
export function nsgLevels(resource, index) {
  const nic = [...nicsOf(resource, index).flatMap((a) => nicNsgs(a, index)), ...placementRefs(resource, index, NSG)];
  return { nic: [...new Set(nic)], subnet: [...new Set(subnetsOf(resource, index).flatMap((s) => subnetNsgs(s, index)))] };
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

function portRange(text) {
  if (text === '*') return ALL_PORTS;
  const [from, to = from] = String(text).split('-').map(Number);
  return { from, to };
}

const protocolOf = (protocol) => (protocol === '*' ? '-1' : String(protocol).toLowerCase());

const listed = (one, many) => [one, ...(many ?? [])].filter((x) => typeof x === 'string' && x !== '');

// 受信の許可を決める属性。どれかが未確定なら、規則を読めない
const RULE_ATTRS = ['access', 'direction', 'priority', 'protocol', 'source_address_prefix', 'source_address_prefixes', 'destination_port_range', 'destination_port_ranges'];

const hasUnknown = (mask) => mask === true || (Array.isArray(mask) && mask.some(hasUnknown));

/** 属性の名前は、NSG の中のブロックと独立した規則で同じ。unknown はこの規則の after_unknown */
function ruleOf(v, { nsg, address, key, asgs, unknown }) {
  return {
    nsg,
    address,
    key,
    access: v.access,
    direction: v.direction,
    priority: v.priority,
    cidrs: listed(v.source_address_prefix, v.source_address_prefixes).map(sourceCidr),
    ports: listed(v.destination_port_range, v.destination_port_ranges).map((text) => ({ protocol: protocolOf(v.protocol), ...portRange(text) })),
    sourceAsgs: asgs.source,
    targetAsgs: asgs.target,
    unread: v.direction !== 'Outbound' && RULE_ATTRS.some((attr) => hasUnknown(unknown?.[attr])),
  };
}

function inlineRules(index) {
  return resourcesOfType(index, NSG).flatMap((nsg) =>
    (Array.isArray(nsg.values.security_rule) ? nsg.values.security_rule : []).map((v, i) => {
      const referenced = refsOfType(nsg.expressions.security_rule, index, ASG);
      const asgs = { source: v.source_application_security_group_ids?.length ? referenced : [], target: v.destination_application_security_group_ids?.length ? referenced : [] };
      return ruleOf(v, { nsg: nsg.address, address: nsg.address, key: `${nsg.address}#${v.name ?? i}`, asgs, unknown: nsg.unknown.security_rule?.[i] });
    }),
  );
}

function separateRules(index) {
  return resourcesOfType(index, 'azurerm_network_security_rule').flatMap((r) =>
    byName(r, 'network_security_group_name', index, NSG).map((nsg) =>
      ruleOf(r.values, {
        nsg,
        address: r.address,
        key: r.address,
        asgs: {
          source: refsOfType(r.expressions.source_application_security_group_ids, index, ASG),
          target: refsOfType(r.expressions.destination_application_security_group_ids, index, ASG),
        },
        unknown: r.unknown,
      }),
    ),
  );
}

const covers = (outer, inner) => (outer.protocol === '-1' || outer.protocol === inner.protocol) && outer.from <= inner.from && inner.to <= outer.to;

/** 優先度の高い（番号の小さい）拒否の規則に全部覆われたポートは、許可として数えない */
function effectivePorts(rule, rules) {
  const denies = rules.filter((d) => d.nsg === rule.nsg && d.access === 'Deny' && d.direction === 'Inbound' && d.priority < rule.priority && d.cidrs.includes('0.0.0.0/0'));
  return rule.ports.filter((port) => !denies.some((d) => d.ports.some((p) => covers(p, port))));
}

/** NSG の受信の許可を、{ key, NSG, 送信元, ポート } の形にそろえる（key はルールとポートごとに一意） */
export function normalizeNsgRules(index) {
  const rules = [...inlineRules(index), ...separateRules(index)];
  return rules
    .filter((r) => r.access === 'Allow' && r.direction === 'Inbound')
    .flatMap((r) => effectivePorts(r, rules).map((ports, i) => ({ ...r, ports, key: `${r.key}:${i}` })));
}

/** 値が未確定で、規則を読めなかった NSG。中に書いた規則でも、別のリソースの規則でも同じ */
export function unreadNsgs(index) {
  const whole = resourcesOfType(index, NSG).filter((nsg) => nsg.unknown.security_rule === true).map((nsg) => nsg.address);
  return new Set([...whole, ...[...inlineRules(index), ...separateRules(index)].filter((rule) => rule.unread).map((rule) => rule.nsg)]);
}
