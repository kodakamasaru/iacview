import { cidrRelation } from '../../cidr.mjs';
import { portLabel } from '../../labels.mjs';
import { publicSubnets } from '../../facts/subnets.mjs';
import { CIDR, INTERNET_ID, isEverywhere } from '../../schema.mjs';
import { edge, joinedBasis, mergeEdges } from '../edges.mjs';
import { tierId } from '../nodes/ids.mjs';

const NO_NETWORK = 'no-network';

const networkOf = (f, id) => f.out('in-network', id)[0]?.to;

const pathBasis = (relations) => joinedBasis([...relations, { basis: 'resolved' }]).basis;

const ROUTE_LABEL = Object.freeze({ 'internet-gateway': 'インターネット', nat: 'NAT', none: '内部' });

function routeRoles(f, subnet) {
  const roles = f.out('route-table', subnet.id).flatMap((table) => f.out('route', table.to).map((route) => f.roleOf(route.to))).filter((role) => role in ROUTE_LABEL);
  return roles.length ? [...new Set(roles)].sort() : ['none'];
}

const routedNetworks = (f) => new Set(f.relations('route-table').map((table) => networkOf(f, table.from) ?? NO_NETWORK));

function subnetGroupId(subnet, f, routed) {
  const net = networkOf(f, subnet.id) ?? NO_NETWORK;
  const routes = routed.has(net) ? routeRoles(f, subnet) : null;
  return { id: tierId(net, routes?.join('+') ?? subnet.id), net, routes };
}

const groupName = ({ routes, subnets }) => (routes ? routes.map((role) => ROUTE_LABEL[role]).join('・') : subnets[0].name);

function buildGroups(f) {
  const subnets = f.resourcesOfRole('subnet');
  const isPublic = publicSubnets(f);
  const routed = routedNetworks(f);
  const groups = subnets.reduce((acc, s) => {
    const { id, net, routes } = subnetGroupId(s, f, routed);
    const info = { address: s.id, name: s.values.label ?? s.name, cidr: s.values.cidr, az: s.values.zone };
    const prev = acc.get(id) ?? { id, net, routes, subnets: [], isPublic: false };
    return new Map(acc).set(id, { ...prev, isPublic: prev.isPublic || isPublic.has(s.id), subnets: [...prev.subnets, info] });
  }, new Map());
  const groupOfSubnet = new Map(subnets.map((s) => [s.id, subnetGroupId(s, f, routed).id]));
  return { groups: [...groups.values()], groupOfSubnet, routed };
}

function cidrSources(cidr, groups, f) {
  const vpcs = f.resourcesOfRole('network').filter((v) => v.values.cidr === cidr).map((v) => v.id);
  if (vpcs.length) return vpcs;
  const tiers = groups.filter((g) => g.subnets.some((s) => cidrRelation(cidr, [s.cidr]) === 'covers')).map((g) => g.id);
  return tiers.length ? tiers : [CIDR.of(cidr)];
}

function gatewayOfNetwork(f) {
  return new Map(f.resourcesOfRole('internet-gateway').map((gateway) => [networkOf(f, gateway.id), gateway.id]));
}

function firewallEdges(f, inView, everywhereOf, groups) {
  const membership = [...inView].flatMap((id) => (f.resource(id) ? f.out('in-firewall', id) : []));
  const members = Map.groupBy(membership, (m) => m.to);
  const membersOf = (firewall) => members.get(firewall) ?? [];

  const rules = Map.groupBy(f.relations('firewall-allow'), (r) => r.detail.rule);
  return [...rules.values()].flatMap((allows) => {
    const { ports } = allows[0].detail;
    const evidence = allows[0].evidence.map((ev) => ({ text: `通信許可 ${portLabel(ports)}`, address: ev.address }));
    return membersOf(allows[0].to).flatMap((targetMember) => {
      const target = targetMember.from;
      const sources = allows.flatMap((allow) => {
        const via = [allow, targetMember];
        if (allow.detail.cidr === undefined) return membersOf(allow.from).map((m) => ({ source: m.from, via: [...via, m] }));
        const cidr = allow.detail.cidr;
        if (isEverywhere(cidr)) {
          const { source, inside } = everywhereOf(target);
          return [{ source, via, cidr, everywhereInside: inside }];
        }
        return cidrSources(cidr, groups, f).map((source) => ({ source, via, cidr }));
      });
      return sources
        .filter(({ source }) => source !== target)
        .map(({ source, via, cidr, everywhereInside }) => ({ ...edge({ source, target, kind: 'firewall', labels: [portLabel(ports)], basis: pathBasis(via), via: via.map((r) => r.id), evidence }), ...(cidr ? { cidr } : {}), ...(everywhereInside ? { everywhereInside } : {}) }));
    });
  });
}

function routeEdges(f, groupOfSubnet, groupById) {
  const exits = [...new Set(f.relations('route').map((route) => route.to))];
  const exitsIn = (group) => exits.filter((id) => f.out('in-subnet', id).some((s) => groupOfSubnet.get(s.to) === group));
  const fromSubnets = f.relations('route-table').flatMap((assoc) => {
    const group = groupOfSubnet.get(assoc.from);
    if (!group) return [];
    const table = assoc.to;
    const association = assoc.detail.association;
    return f.out('route', table).flatMap((route) => {
      const { cidr, via } = route.detail;
      const isIgw = f.roleOf(route.to) === 'internet-gateway';
      const sources = isIgw && groupById.get(group)?.isPublic ? exitsIn(group) : [group];
      return sources.map((source) =>
        edge({
          source,
          target: route.to,
          kind: 'route',
          labels: [cidr ?? 'route'],
          basis: pathBasis([assoc, route]),
          via: [assoc.id, route.id],
          evidence: [
            { text: `ルート ${cidr}`, address: via },
            ...(via !== table ? [{ text: 'ルートテーブル', address: table }] : []),
            association ? { text: 'サブネット関連付け', address: association } : { text: 'メインルートテーブル（関連付けなし）', address: table },
          ],
        }),
      );
    });
  });
  const gatewayToInternet = f.resourcesOfRole('internet-gateway').map((gateway) =>
    edge({ source: INTERNET_ID, target: gateway.id, kind: 'route', labels: [], basis: 'resolved', bidirectional: true, evidence: [{ text: 'インターネットの出入口', address: gateway.id }] }),
  );
  return [...fromSubnets, ...gatewayToInternet];
}

function placementOf(f, id, groupOfSubnet, groups) {
  const groupIds = [...new Set(f.out('in-subnet', id).map((s) => groupOfSubnet.get(s.to)))].filter(Boolean);
  if (groupIds.length === 1) return groupIds[0];
  if (groupIds.length > 1) return groups.find((g) => g.id === groupIds[0]).net;
  if (f.roleOf(id) === 'network') return null;
  return networkOf(f, id) ?? f.out('in-firewall', id).map((firewall) => networkOf(f, firewall.to)).find(Boolean) ?? null;
}

export function buildNetworkView(f, nodeIds, regionIdOf, primaryRegionId) {
  const { groups, groupOfSubnet, routed } = buildGroups(f);
  const gateways = gatewayOfNetwork(f);
  const groupById = new Map(groups.map((g) => [g.id, g]));

  const opensOwnPorts = (id) => f.out('in-firewall', id).some((m) => m.to === id);
  const regionIfOpensOwnPorts = (id) => (opensOwnPorts(id) ? regionIdOf(id) : null);
  const frameOf = (id) => placementOf(f, id, groupOfSubnet, groups) ?? regionIfOpensOwnPorts(id);
  const placed = [...nodeIds].map((id) => [id, frameOf(id)]).filter(([, parent]) => parent !== null);

  const networkIds = [...nodeIds].filter((id) => f.roleOf(id) === 'network');
  const parents = Object.fromEntries([...placed, ...groups.map((g) => [g.id, g.net]), ...networkIds.map((v) => [v, regionIdOf(v)])]);
  const inView = new Set([primaryRegionId, ...networkIds.map(regionIdOf), ...networkIds, ...groups.map((g) => g.id), ...placed.flat()]);

  const placedIn = new Map(placed);
  const entryOf = (target) => {
    const group = groupById.get(placedIn.get(target));
    return group?.isPublic ? gateways.get(group.net) : undefined;
  };
  const THROUGH_FIREWALL = new Set(['network', 'endpoint']);
  const reachedByNetwork = new Set(f.relations('internet-access').filter((r) => THROUGH_FIREWALL.has(r.detail.via)).map((r) => r.to));
  const decided = (target) => ['public', 'private'].includes(f.resource(target)?.exposure);
  const knownNetwork = (net) => (net && net !== NO_NETWORK ? net : undefined);
  const networkOfTarget = (target) =>
    knownNetwork(groupById.get(placedIn.get(target))?.net) ?? networkOf(f, target) ?? f.out('in-firewall', target).map((m) => networkOf(f, m.to)).find(Boolean);
  const everywhereOf = (target) => {
    const inside = !reachedByNetwork.has(target) && decided(target) ? networkOfTarget(target) : undefined;
    return inside ? { source: inside, inside: true } : { source: entryOf(target) ?? INTERNET_ID, inside: false };
  };
  const isAncestor = (a, b) => {
    for (let cur = parents[b]; cur; cur = parents[cur]) if (cur === a) return true;
    return false;
  };
  const ruleEdges = firewallEdges(f, inView, everywhereOf, groups);
  const ruleLabel = (e) => (e.everywhereInside ? `${e.cidr} ${e.labels[0]}` : e.labels[0]);
  const isNote = (e) => isAncestor(e.source, e.target);
  const lineOf = ({ cidr: _cidr, everywhereInside: _inside, ...e }) => e;
  const edges = mergeEdges([...ruleEdges.filter((e) => !isNote(e)).map((e) => ({ ...lineOf(e), labels: [ruleLabel(e)] })), ...routeEdges(f, groupOfSubnet, groupById)]);
  const notes = Object.fromEntries(
    [...Map.groupBy(ruleEdges.filter(isNote), (e) => e.target)].map(([target, list]) => [
      target,
      [...Map.groupBy(list, (e) => e.source)].map(([from, byFrom]) => ({ from, label: [...new Set(byFrom.map(ruleLabel))].join(', ') })),
    ]),
  );
  const frameIds = new Set([...groups.map((g) => g.id), ...f.resourcesOfRole('network').map((v) => v.id)]);
  const endpoints = edges.flatMap((e) => [e.source, e.target]);
  const extraNodes = endpoints.filter((id) => !inView.has(id));

  const groupNodes = groups.map((g) => ({
    id: g.id,
    ...(routed.has(g.net) ? { type: g.isPublic ? 'public-subnet' : 'private-subnet', kind: g.isPublic ? 'Public subnet' : 'Private subnet' } : { type: 'subnet', kind: 'Subnet' }),
    name: groupName(g),
    category: 'group',
    summary: [...new Set(g.subnets.map((s) => s.az?.slice(-2)))].join(' / '),
    attrs: { subnets: g.subnets },
    settings: [],
    address: null,
  }));

  return {
    groupNodes,
    notes,
    frameEdges: ruleEdges.filter((e) => frameIds.has(e.source)),
    view: {
      nodes: [...new Set([...inView, ...extraNodes])],
      parents,
      edges,
    },
  };
}
