import { allRefsOf, exprAt, referencing, refsOfType, resourcesOfType, sameStack, valueAt } from '../../../../model/extract/plan/plan.mjs';
import { writtenButUnknown } from '../../../../iac/terraform/unknown.mjs';
import { idPointsAt, pointsAt } from '../arm/resource-id.mjs';
import { ALL_PROTOCOLS, isAllPorts } from '../../../../model/schema.mjs';

export const SUBNET = 'azurerm_subnet';
const VNET = 'azurerm_virtual_network';
const NIC = 'azurerm_network_interface';
const NSG = 'azurerm_network_security_group';
const ASG = 'azurerm_application_security_group';

const NOT_PLACEMENT = new Set(['network_rules', 'network_acls', 'network_rule_set', 'network_rulesets', 'virtual_network_rule', 'virtual_network_subnet_ids']);
const SUBNET_ATTACHMENTS = ['azurerm_app_service_virtual_network_swift_connection', 'azurerm_subnet_nat_gateway_association', 'azurerm_application_load_balancer_subnet_association'];

function placementRefs(resource, index, type) {
  const exprs = Object.entries(resource.expressions ?? {}).filter(([attr]) => !NOT_PLACEMENT.has(attr)).map(([, expr]) => expr);
  return [...new Set(exprs.flatMap((expr) => allRefsOf(expr, index)))].filter((a) => index.get(a).type === type);
}

export const nicsOf = (resource, index) => placementRefs(resource, index, NIC);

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

export function vnetsOf(resource, index) {
  const viaNics = nicsOf(resource, index).flatMap((nic) => placementRefs(index.get(nic), index, VNET));
  return [...new Set([...placementRefs(resource, index, VNET), ...viaNics])];
}

const allNsgs = (index) => [...resourcesOfType(index, NSG), ...resourcesOfType(index, NSG, 'data')];

const NO_NSG = Object.freeze([]);
const NSG_UNIDENTIFIED = null;

function nsgAt(holder, path, index, { alwaysSet }) {
  const expr = exprAt(holder.expressions, path);
  const refs = refsOfType(expr, index, NSG);
  if (refs.length) return refs;
  const value = valueAt(holder, path);
  if (value === '') return NO_NSG;
  if (typeof value !== 'string') return alwaysSet || expr?.references ? NSG_UNIDENTIFIED : NO_NSG;
  const found = allNsgs(index).filter((nsg) => idPointsAt(value, nsg) === true).map((nsg) => nsg.address);
  return found.length ? found : NSG_UNIDENTIFIED;
}

function associatedNsgs(target, type, attr, index) {
  return resourcesOfType(index, type).flatMap((association) => {
    const applies = pointsAt(association, attr, target, index);
    if (applies === false) return [];
    return [applies === null || association.conditional ? NSG_UNIDENTIFIED : nsgAt(association, 'network_security_group_id', index, { alwaysSet: true })];
  });
}

const nicNsgs = (nic, index) => [...associatedNsgs(nic, 'azurerm_network_interface_security_group_association', 'network_interface_id', index), nsgAt(nic, 'network_security_group_id', index, { alwaysSet: false })];

const isBodyUnread = (subnet) => subnet.mode === 'managed' && !['address_prefixes', 'address_prefix'].some((attr) => attr in subnet.values || attr in subnet.unknown);

function subnetNsgs(subnet, index) {
  const associated = associatedNsgs(subnet, 'azurerm_subnet_network_security_group_association', 'subnet_id', index);
  return [...associated, nsgAt(subnet, 'network_security_group_id', index, { alwaysSet: subnet.mode === 'data' }), ...(isBodyUnread(subnet) ? [NSG_UNIDENTIFIED] : [])];
}

const blockCount = (resource) => (Array.isArray(resource.values.network_interface) ? resource.values.network_interface.length : 0);
const blockNsgs = (resource, i, index) => nsgAt(resource, `network_interface.${i}.network_security_group_id`, index, { alwaysSet: false });

function levelOf(found, unreadRules) {
  const nsgs = [...new Set(found.filter(Boolean).flat())];
  const unread = found.includes(NSG_UNIDENTIFIED) || nsgs.some((a) => unreadRules.has(a));
  return { state: unread ? 'unread' : nsgs.length ? 'read' : 'none', nsgs };
}

function levelsOf(nicFound, subnets, index, unreadRules) {
  return {
    nic: levelOf(nicFound, unreadRules),
    subnet: levelOf(subnets.length ? subnets.flatMap((a) => subnetNsgs(index.get(a), index)) : [NSG_UNIDENTIFIED], unreadRules),
  };
}

export const nicNsgLevels = (nic, index, unreadRules) => levelsOf(nicNsgs(nic, index), placementRefs(nic, index, SUBNET), index, unreadRules);

export function blockNsgLevels(resource, i, index, unreadRules) {
  const refs = allRefsOf(exprAt(resource.expressions, `network_interface.${i}`), index);
  const ofType = (type) => refs.filter((a) => index.get(a).type === type);
  return levelsOf([ofType(NSG), blockNsgs(resource, i, index)], ofType(SUBNET), index, unreadRules);
}

export const subnetCidrs = (subnet) => listed(subnet?.values.address_prefix, subnet?.values.address_prefixes);

export function nsgsOf(resource, index) {
  const nicFound = nicsOf(resource, index).flatMap((a) => nicNsgs(index.get(a), index));
  const blocks = Array.from({ length: blockCount(resource) }, (_, i) => blockNsgs(resource, i, index));
  const subnets = subnetsOf(resource, index).flatMap((a) => subnetNsgs(index.get(a), index));
  return [...new Set([...nicFound, placementRefs(resource, index, NSG), ...blocks, ...subnets].filter(Boolean).flat())];
}

export function asgsOf(resource, index) {
  const viaNics = nicsOf(resource, index).flatMap((nic) => referencing(index, nic, 'azurerm_network_interface_application_security_group_association'))
    .flatMap((a) => refsOfType(a.expressions.application_security_group_id, index, ASG));
  return [...new Set([...placementRefs(resource, index, ASG), ...viaNics])];
}

const EVERYWHERE_SOURCE = new Set(['*', 'Any', 'any', 'Internet', 'internet', '0.0.0.0/0', '::/0']);
const ALL_PORTS = Object.freeze({ from: 0, to: 65535 });

const sourceCidr = (source) => (EVERYWHERE_SOURCE.has(source) ? '0.0.0.0/0' : source);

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

const RULE_ATTRS = ['access', 'direction', 'priority', 'protocol', 'source_address_prefix', 'source_address_prefixes', 'destination_port_range', 'destination_port_ranges'];

const EGRESS_ATTRS = ['access', 'direction', 'priority', 'protocol', 'source_address_prefix', 'source_address_prefixes', 'destination_address_prefix', 'destination_address_prefixes', 'destination_port_range', 'destination_port_ranges'];

const hasUnknown = (mask) => mask === true || (Array.isArray(mask) && mask.some(hasUnknown));

const asgLost = (written, resolved) => (written?.length ?? 0) > 0 && resolved.length === 0;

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

function effectivePorts(rule, rules) {
  const denies = rules.filter((d) => d.nsg === rule.nsg && d.access === 'Deny' && d.direction === 'Inbound' && d.priority < rule.priority && d.cidrs.includes('0.0.0.0/0'));
  return rule.ports.filter((port) => !denies.some((d) => d.ports.some((p) => covers(p, port))));
}

export function normalizeNsgRules(index) {
  const rules = allRules(index).filter((rule) => rule.attached);
  return rules
    .filter((r) => r.access === 'Allow' && r.direction === 'Inbound')
    .flatMap((r) => effectivePorts(r, rules).map((ports, i) => ({ ...r, ports, key: `${r.key}:${i}` })));
}

const WIDE_DESTINATIONS = new Set(['0.0.0.0/0', '::/0', 'VirtualNetwork']);
const WIDE_SOURCES = new Set(['0.0.0.0/0', '::/0', 'VirtualNetwork']);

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

export function unreadNsgs(index) {
  return new Set([...wholeUnreadNsgs(index), ...allRules(index).filter((rule) => rule.unread || !rule.attached).map((rule) => rule.nsg)]);
}

export const wholeUnreadNsgs = (index) => allNsgs(index).filter((nsg) => writtenButUnknown(nsg, 'security_rule') || nsg.conditional || (nsg.mode === 'data' && !Array.isArray(nsg.values.security_rule))).map((nsg) => nsg.address);
