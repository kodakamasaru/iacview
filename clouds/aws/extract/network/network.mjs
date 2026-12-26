import { blocksOf, refsOf, refsOfType, constOf, resourcesOfType, allRefsOf, exprAt, valueAt } from '../../../../model/extract/plan/plan.mjs';
import { unreadText, writtenButUnknown } from '../../../../iac/terraform/unknown.mjs';
import { protocolName } from '../../../../model/extract/network/protocol.mjs';
import { ALL_PROTOCOLS } from '../../../../model/schema.mjs';
import { CATALOG, isGenericNode } from '../types/catalog.mjs';

function placementOf(resource) {
  const row = CATALOG[resource.type]?.placement;
  if (row || !isGenericNode(resource)) return row ?? {};
  const attrs = Object.keys(resource.expressions ?? {});
  return { subnets: attrs, sgs: attrs };
}

const topAttribute = (path) => path.split('.')[0];

function refsUnderTopAttribute(expressions, path, index, type) {
  return allRefsOf(expressions?.[topAttribute(path)], index).filter((a) => index.get(a).type === type);
}

function narrowedByAppliedId(candidates, resource, path, index) {
  const ids = new Set([valueAt(resource, path)].flat());
  const matched = candidates.filter((a) => ids.has(index.get(a).values.id));
  return matched.length ? matched : candidates;
}

function attachmentsOf(resource, { attachments }, index) {
  if (!attachments) return [];
  return resourcesOfType(index, attachments.type).filter((a) => refsOf(a.expressions[attachments.ownerAttr], index).includes(resource.address));
}

function subnetsViaGroup(resource, { subnetGroup }, index) {
  if (!subnetGroup) return [];
  return refsOfType(resource.expressions[subnetGroup.attr], index, subnetGroup.type).flatMap((g) => refsOf(index.get(g).expressions.subnet_ids, index));
}

export function subnetsOf(resource, index) {
  const p = placementOf(resource);
  const direct = (p.subnets ?? []).flatMap((path) => narrowedByAppliedId(refsUnderTopAttribute(resource.expressions, path, index, 'aws_subnet'), resource, path, index));
  const viaAttachments = attachmentsOf(resource, p, index).flatMap((a) => refsOf(a.expressions.subnet_id, index));
  return [...new Set([...direct, ...subnetsViaGroup(resource, p, index), ...viaAttachments])].filter((a) => index.get(a).type === 'aws_subnet');
}

export function securityGroupsOf(resource, index) {
  const p = placementOf(resource);
  const direct = (p.sgs ?? []).flatMap((path) => refsUnderTopAttribute(resource.expressions, path, index, 'aws_security_group'));
  const viaAttachments = attachmentsOf(resource, p, index).flatMap((a) => refsOf(a.expressions.security_groups, index));
  return [...new Set([...direct, ...viaAttachments])].filter((a) => index.get(a).type === 'aws_security_group');
}

function leavesPlan(index, { value, unknown, refs }) {
  const known = new Set(refs.flatMap((a) => [index.get(a).values.id, index.get(a).values.name]));
  const outside = [value].flat().filter((v) => typeof v === 'string' && v !== '' && !known.has(v));
  return outside.length > 0 || [unknown].flat().filter((u) => u === true).length > refs.length;
}

function placedOutside(resource, paths = [], index, type) {
  return paths.some((path) => {
    if (exprAt(resource.expressions, path) === undefined) return false;
    return leavesPlan(index, { value: exprAt(resource.values, path), unknown: exprAt(resource.unknown, path), refs: refsUnderTopAttribute(resource.expressions, path, index, type) });
  });
}

export const hasSubnetOutside = (resource, index) => placedOutside(resource, CATALOG[resource.type]?.placement?.subnets, index, 'aws_subnet');
export const hasSgOutside = (resource, index) => placedOutside(resource, CATALOG[resource.type]?.placement?.sgs, index, 'aws_security_group');

export function subnetTables(index) {
  const defaultTableOf = new Map(
    resourcesOfType(index, 'aws_route_table')
      .flatMap((rt) => refsOfType(rt.expressions.default_route_table_id, index, 'aws_vpc').map((vpc) => [vpc, rt.address])),
  );
  const associations = resourcesOfType(index, 'aws_route_table_association');
  const explicit = associations.flatMap((assoc) => {
    const table = refsOfType(assoc.expressions.route_table_id, index, 'aws_route_table')[0]
      ?? defaultTableOf.get(refsOfType(assoc.expressions.route_table_id, index, 'aws_vpc')[0]);
    return table ? refsOfType(assoc.expressions.subnet_id, index, 'aws_subnet').map((subnet) => [subnet, { table, via: assoc.address }]) : [];
  });
  const associated = new Set(associations.flatMap((assoc) => refsOfType(assoc.expressions.subnet_id, index, 'aws_subnet')));
  // https://github.com/awsdocs/amazon-vpc-user-guide/blob/master/doc_source/VPC_Route_Tables.md
  const onMainTable = resourcesOfType(index, 'aws_subnet')
    .filter((sn) => !associated.has(sn.address))
    .flatMap((sn) => {
      const table = defaultTableOf.get(refsOfType(sn.expressions.vpc_id, index, 'aws_vpc')[0]);
      return table ? [[sn.address, { table, via: null }]] : [];
    });
  return new Map([...explicit, ...onMainTable]);
}

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/vpc_security_group_ingress_rule.html.markdown
const ALL_PROTOCOLS_NUMBER = -1;

const isAllProtocols = (protocol) => String(protocol) === String(ALL_PROTOCOLS_NUMBER);

function portsOf(protocol, from, to) {
  return { protocol: isAllProtocols(protocol) ? ALL_PROTOCOLS : protocolName(protocol), from, to };
}

function usesSgSource(rule, attr) {
  return rule.unknown?.[attr] === true || typeof rule.values[attr] === 'string';
}

const isUnknown = (flag) => [flag].flat().includes(true);

function cidrsAt(rule, attr) {
  return [constOf(rule.expressions[attr]) ?? rule.values[attr]].flat().filter((c) => typeof c === 'string');
}

function unreadSource(values, unknown, cidrAttrs, prefixAttr) {
  return unknown === true || [...cidrAttrs, prefixAttr].some((attr) => isUnknown(unknown?.[attr])) || [values?.[prefixAttr]].flat().some(Boolean);
}

function sgsAt(rule, attr, index) {
  const refs = refsOfType(rule.expressions[attr], index, 'aws_security_group');
  if (refs.length) return refs;
  const value = rule.values[attr];
  return typeof value === 'string' ? resourcesOfType(index, 'aws_security_group').filter((sg) => sg.values.id === value).map((sg) => sg.address) : [];
}

const unreadDestination = (rule, attr, index, direction) => direction === 'egress' && usesSgSource(rule, attr) && sgsAt(rule, attr, index).length === 0;

const selfOf = (values, unknown) => ({ self: values?.self === true, selfUnread: isUnknown(unknown?.self) });

const targetOf = (r, index) => sgsAt(r, 'security_group_id', index)[0];

export function normalizeSgRules(index, direction = 'ingress') {
  return allSgRules(index, direction).filter((r) => r.target);
}

export const hasUnplacedEgress = (index) => allSgRules(index, 'egress').some((r) => !r.target);

function allSgRules(index, direction) {
  const withSelf = (rule) => ({ ...rule, sourceSgs: rule.self ? [...new Set([...rule.sourceSgs, rule.target])] : rule.sourceSgs });
  const ingressRules = resourcesOfType(index, `aws_vpc_security_group_${direction}_rule`).map((r) => ({
    address: r.address,
    target: targetOf(r, index),
    sourceSgs: usesSgSource(r, 'referenced_security_group_id') ? sgsAt(r, 'referenced_security_group_id', index) : [],
    cidrs: [...cidrsAt(r, 'cidr_ipv4'), ...cidrsAt(r, 'cidr_ipv6')],
    key: r.address,
    ports: portsOf(r.values.ip_protocol, r.values.from_port, r.values.to_port),
    unread: unreadSource(r.values, r.unknown, ['cidr_ipv4', 'cidr_ipv6'], 'prefix_list_id') || unreadDestination(r, 'referenced_security_group_id', index, direction),
  }));
  const legacyRules = resourcesOfType(index, 'aws_security_group_rule')
    .filter((r) => (r.values.type === 'egress') === (direction === 'egress'))
    .map((r) => ({
      address: r.address,
      target: targetOf(r, index),
      sourceSgs: usesSgSource(r, 'source_security_group_id') ? sgsAt(r, 'source_security_group_id', index) : [],
      ...selfOf(r.values, r.unknown),
      cidrs: [...cidrsAt(r, 'cidr_blocks'), ...cidrsAt(r, 'ipv6_cidr_blocks')],
      key: r.address,
      ports: portsOf(r.values.protocol, r.values.from_port, r.values.to_port),
      unread: unreadSource(r.values, r.unknown, ['cidr_blocks', 'ipv6_cidr_blocks'], 'prefix_list_ids') || unreadDestination(r, 'source_security_group_id', index, direction) || (direction === 'egress' && isUnknown(r.unknown?.self)),
    }));
  return [...ingressRules, ...legacyRules, ...inlineRules(index, direction)].map(withSelf);
}

const SG_RULES = ['aws_vpc_security_group_ingress_rule', 'aws_security_group_rule'];

export function unreadSgs(index) {
  if (SG_RULES.flatMap((type) => resourcesOfType(index, type)).some((rule) => rule.values.type !== 'egress' && unreadText(rule, 'security_group_id', index))) return new Set(resourcesOfType(index, 'aws_security_group').map((sg) => sg.address));
  const fromRules = normalizeSgRules(index).filter((rule) => rule.unread).map((rule) => rule.target);
  return new Set([...fromRules, ...resourcesOfType(index, 'aws_security_group', 'data').map((sg) => sg.address)]);
}

function inlineRules(index, direction) {
  return resourcesOfType(index, 'aws_security_group').flatMap((sg) => {
    if (writtenButUnknown(sg, direction)) return [{ address: sg.address, target: sg.address, sourceSgs: [], cidrs: [], key: `${sg.address}#unread`, ports: portsOf(), unread: true }];
    const entries = Array.isArray(sg.values[direction]) ? sg.values[direction] : [];
    const referenced = allRefsOf(sg.expressions[direction], index).filter((a) => index.get(a).type === 'aws_security_group' && a !== sg.address);
    return entries.map((entry, i) => {
      const usesSg = sg.unknown[direction]?.[i]?.security_groups === true || (entry?.security_groups ?? []).length > 0;
      return {
        address: sg.address,
        target: sg.address,
        sourceSgs: usesSg ? referenced : [],
        ...selfOf(entry, sg.unknown[direction]?.[i]),
        cidrs: [...(entry?.cidr_blocks ?? []), ...(entry?.ipv6_cidr_blocks ?? [])].filter((c) => typeof c === 'string'),
        key: `${sg.address}#${i}`,
        ports: portsOf(entry?.protocol, entry?.from_port, entry?.to_port),
        unread: unreadSource(entry, sg.unknown[direction]?.[i], ['cidr_blocks', 'ipv6_cidr_blocks'], 'prefix_list_ids') || (direction === 'egress' && selfOf(entry, sg.unknown[direction]?.[i]).selfUnread),
      };
    });
  });
}

const ROUTE_TARGET_KEYS = ['gateway_id', 'nat_gateway_id', 'transit_gateway_id', 'vpc_endpoint_id', 'egress_only_gateway_id', 'network_interface_id'];
// https://github.com/awsdocs/amazon-vpc-user-guide/blob/master/doc_source/VPC_NAT_Instance.md
const NAT_INSTANCE_TYPES = ['aws_instance', 'aws_network_interface'];
const ROUTE_TARGET_TYPES = new Set(['aws_internet_gateway', 'aws_nat_gateway', 'aws_ec2_transit_gateway', 'aws_vpc_endpoint', 'aws_egress_only_internet_gateway', ...NAT_INSTANCE_TYPES]);

const isRouteTarget = (address, index) => ROUTE_TARGET_TYPES.has(index.get(address).type);

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/route_table.html.markdown
export function routesOf(rt, index) {
  const expr = rt.expressions.route;
  const inline = Array.isArray(expr) ? routeBlocks(rt, expr, index) : routesInOneExpression(rt, expr, index);
  return [...inline, ...standaloneRoutes(rt, index)].filter((route) => route.targets.length);
}

function routeBlocks(rt, blocks, index) {
  return blocks.map((route) => ({ cidr: constOf(route.cidr_block), targets: ROUTE_TARGET_KEYS.flatMap((k) => refsOf(route[k], index)), via: rt.address }));
}

function routesInOneExpression(rt, expr, index) {
  const cidrs = blocksOf(rt.values.route).map((r) => r.cidr_block).filter(Boolean);
  const targets = refsOf(expr, index).filter((a) => isRouteTarget(a, index));
  return targets.length ? [{ cidr: cidrs.join(', ') || null, targets, via: rt.address }] : [];
}

function standaloneRoutes(rt, index) {
  return resourcesOfType(index, 'aws_route')
    .filter((r) => refsOf(r.expressions.route_table_id, index).includes(rt.address))
    .map((r) => ({
      cidr: r.values.destination_cidr_block ?? r.values.destination_ipv6_cidr_block ?? null,
      targets: ROUTE_TARGET_KEYS.flatMap((k) => refsOf(r.expressions[k], index)).filter((a) => isRouteTarget(a, index)),
      via: r.address,
    }));
}

const external = (gateway) => (gateway === 'local' ? undefined : gateway);

function gatewayOutside(rt, index) {
  const expr = rt.expressions.route;
  const rows = [expr].flat().filter((row) => row?.gateway_id !== undefined);
  const inBlocks = rows.some(({ gateway_id: gateway }) => leavesPlan(index, { value: external(constOf(gateway)), unknown: constOf(gateway) === undefined, refs: refsOf(gateway, index) }));
  const inValues = leavesPlan(index, {
    value: blocksOf(rt.values.route).map((r) => external(r.gateway_id)),
    unknown: expr === undefined || Array.isArray(expr) ? false : rt.unknown.route,
    refs: allRefsOf(expr, index),
  });
  const standalone = resourcesOfType(index, 'aws_route')
    .filter((r) => refsOf(r.expressions.route_table_id, index).includes(rt.address) && r.expressions.gateway_id !== undefined)
    .some((r) => leavesPlan(index, { value: r.values.gateway_id, unknown: r.unknown.gateway_id, refs: refsOf(r.expressions.gateway_id, index) }));
  return inBlocks || inValues || standalone;
}

const ATTACHED_ROUTES = [['aws_route', 'route_table_id'], ['aws_route_table_association', 'subnet_id']];

export function unreadRouteTables(index) {
  const tables = resourcesOfType(index, 'aws_route_table');
  const ownerless = ATTACHED_ROUTES.some(([type, attr]) => resourcesOfType(index, type).some((r) => unreadText(r, attr, index)));
  return new Set((ownerless ? tables : tables.filter((rt) => gatewayOutside(rt, index))).map((rt) => rt.address));
}
