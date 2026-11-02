// 導出（NW 視点）: 正本の置き場所・ファイアウォール・経路の事実から、「どこに置かれていて」「どこからどこへ通信が許可されているか」を描く
//   - 配置   : サブネットを Tier タグ（無ければ名前から AZ を落としたもの）で「サブネット層」にまとめ、リソースを入れる
//   - 通信   : ファイアウォールの規則の「参照元ファイアウォール → 対象ファイアウォール」を、それぞれのファイアウォールを持つリソース同士の矢印にする
//   - 経路   : ルートテーブルの route を「サブネット層 → インターネットの出入口 / NAT」の矢印にする
import { INTERNET_ID, edge, mergeEdges, weakerBasis } from '../common.mjs';
import { publicSubnets } from '../facts/subnets.mjs';

// サブネットの名前の末尾の AZ（private_1a、public-c、app_az1 など）。同じ役割の AZ 違いを1つの層にまとめるのに使う
const AZ_SUFFIX = /[_-](?:\d?[a-f]|az\d+)$/i;

// どこからでも、を表す CIDR（IPv4 と IPv6）
const EVERYWHERE = new Set(['0.0.0.0/0', '::/0']);

export function portLabel({ protocol, from, to }) {
  if (protocol === '-1' || protocol === 'all') return 'all';
  return from === to ? `${protocol}/${from}` : `${protocol}/${from}-${to}`;
}

const networkOf = (f, id) => f.out('in-network', id)[0]?.to;

/** 関係をつないで作った線の確度。不確かな関係があれば、それに合わせる */
const joinedBasis = (relations) => relations.map((r) => r.basis).reduce(weakerBasis, 'resolved');

function subnetGroupId(subnet, f) {
  const net = networkOf(f, subnet.id) ?? 'no-network';
  const tier = subnet.values.tier ?? subnet.name.replace(AZ_SUFFIX, '');
  return { id: `tier:${net}:${tier}`, net, tier };
}

function buildGroups(f) {
  const subnets = f.resourcesOfRole('subnet');
  const isPublic = publicSubnets(f);
  const groups = subnets.reduce((acc, s) => {
    const { id, net, tier } = subnetGroupId(s, f);
    const info = { address: s.id, name: s.values.label ?? s.name, cidr: s.values.cidr, az: s.values.zone };
    const prev = acc.get(id) ?? { id, net, tier, subnets: [], isPublic: false };
    return new Map(acc).set(id, { ...prev, isPublic: prev.isPublic || isPublic.has(s.id), subnets: [...prev.subnets, info] });
  }, new Map());
  const groupOfSubnet = new Map(subnets.map((s) => [s.id, subnetGroupId(s, f).id]));
  return { groups: [...groups.values()], groupOfSubnet };
}

/** "10.0.0.0/16" → [開始, 終了]（IPv4 のみ） */
function cidrRange(cidr) {
  const m = typeof cidr === 'string' && cidr.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/);
  if (!m) return null;
  const base = m.slice(1, 5).reduce((acc, o) => acc * 256 + Number(o), 0);
  const size = 2 ** (32 - Number(m[5]));
  const start = base - (base % size);
  return [start, start + size - 1];
}

function contains(outer, inner) {
  const a = cidrRange(outer);
  const b = cidrRange(inner);
  return Boolean(a && b && a[0] <= b[0] && b[1] <= a[1]);
}

/**
 * ファイアウォールの規則の CIDR を、図のどこからの通信かに置き換える。
 *   ネットワークの CIDR そのもの → ネットワーク、サブネットの CIDR を含む → そのサブネット層、それ以外 → CIDR のノード
 */
function cidrSources(cidr, groups, f) {
  const vpcs = f.resourcesOfRole('network').filter((v) => v.values.cidr === cidr).map((v) => v.id);
  if (vpcs.length) return vpcs;
  const tiers = groups.filter((g) => g.subnets.some((s) => contains(cidr, s.cidr))).map((g) => g.id);
  return tiers.length ? tiers : [`cidr:${cidr}`];
}

/** ネットワークごとのインターネットの出入口（インターネットからの通信の入口） */
function gatewayOfNetwork(f) {
  return new Map(f.resourcesOfRole('internet-gateway').map((gateway) => [networkOf(f, gateway.id), gateway.id]));
}

function firewallEdges(f, inView, entryOf, groups) {
  const membership = [...inView].flatMap((id) => (f.resource(id) ? f.out('in-firewall', id) : []));
  const members = Map.groupBy(membership, (m) => m.to);
  const membersOf = (firewall) => members.get(firewall) ?? [];

  // 1つのルールが複数のファイアウォール・CIDR を許可していることがあるので、ルールごとにまとめて辿る
  const rules = Map.groupBy(f.relations('firewall-allow'), (r) => r.detail.rule);
  return [...rules.values()].flatMap((allows) => {
    const { ports } = allows[0].detail;
    const evidence = allows[0].evidence.map((ev) => ({ text: `通信許可 ${portLabel(ports)}`, address: ev.address }));
    return membersOf(allows[0].to).flatMap((targetMember) => {
      const target = targetMember.from;
      // どこからでもの許可は、実際の経路どおりインターネットの出入口から入ってくる線にする
      const internet = entryOf(target) ?? INTERNET_ID;
      const sources = allows.flatMap((allow) => {
        const via = [allow, targetMember];
        if (allow.detail.cidr === undefined) return membersOf(allow.from).map((m) => ({ source: m.from, via: [...via, m] }));
        const cidr = allow.detail.cidr;
        return (EVERYWHERE.has(cidr) ? [internet] : cidrSources(cidr, groups, f)).map((source) => ({ source, via }));
      });
      return sources
        .filter(({ source }) => source !== target)
        .map(({ source, via }) => edge({ source, target, kind: 'firewall', labels: [portLabel(ports)], basis: joinedBasis(via), via: via.map((r) => r.id), evidence }));
    });
  });
}

function routeEdges(f, groupOfSubnet, groupById) {
  const nats = f.resourcesOfRole('nat');
  const natsIn = (group) => nats.filter((nat) => f.out('in-subnet', nat.id).some((s) => groupOfSubnet.get(s.to) === group)).map((nat) => nat.id);
  const fromSubnets = f.relations('route-table').flatMap((assoc) => {
    const group = groupOfSubnet.get(assoc.from);
    if (!group) return [];
    const table = assoc.to;
    const association = assoc.detail.association;
    return f.out('route', table).flatMap((route) => {
      const { cidr, via } = route.detail;
      // パブリックサブネットからインターネットの出入口へ外向きに出ていくのは NAT なので、NAT → インターネットの出入口として描く
      const isIgw = f.roleOf(route.to) === 'internet-gateway';
      const sources = isIgw && groupById.get(group)?.isPublic ? natsIn(group) : [group];
      return sources.map((source) =>
        edge({
          source,
          target: route.to,
          kind: 'route',
          labels: [cidr ?? 'route'],
          basis: joinedBasis([assoc, route]),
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

/** リソースを入れる枠。サブネット層 > ネットワーク（サブネットが無くネットワークに属するもの、ファイアウォールのネットワーク）の順に決める */
function placementOf(f, id, groupOfSubnet, groups) {
  const groupIds = [...new Set(f.out('in-subnet', id).map((s) => groupOfSubnet.get(s.to)))].filter(Boolean);
  if (groupIds.length === 1) return groupIds[0];
  if (groupIds.length > 1) return groups.find((g) => g.id === groupIds[0]).net;
  // サブネットを持たないがネットワークに属するもの（インターネットの出入口、ゲートウェイ型のネットワークエンドポイントなど）はネットワークの枠に入れる。
  // サブネットの指定は無いがファイアウォールは付いているものは、ファイアウォールが属するネットワークに入れる
  if (f.roleOf(id) === 'network') return null;
  return networkOf(f, id) ?? f.out('in-firewall', id).map((firewall) => networkOf(f, firewall.to)).find(Boolean) ?? null;
}

/**
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {Set<string>} nodeIds 図に出すリソースのアドレス
 */
export function buildNetworkView(f, nodeIds, regionIdOf, primaryRegionId) {
  const { groups, groupOfSubnet } = buildGroups(f);
  const gateways = gatewayOfNetwork(f);
  const groupById = new Map(groups.map((g) => [g.id, g]));

  // ネットワークの外で、自分のポートをインターネットに開いているもの（ファイアウォールに頼らない入口）は、リージョンの枠に置いて線を引く
  const listens = (id) => f.out('in-firewall', id).some((m) => m.to === id);
  const placed = [...nodeIds].map((id) => [id, placementOf(f, id, groupOfSubnet, groups) ?? (listens(id) ? regionIdOf(id) : null)]).filter(([, parent]) => parent !== null);

  const networkIds = [...nodeIds].filter((id) => f.roleOf(id) === 'network');
  const parents = Object.fromEntries([...placed, ...groups.map((g) => [g.id, g.net]), ...networkIds.map((v) => [v, regionIdOf(v)])]);
  const inView = new Set([primaryRegionId, ...networkIds.map(regionIdOf), ...networkIds, ...groups.map((g) => g.id), ...placed.flat()]);

  const placedIn = new Map(placed);
  const entryOf = (target) => {
    const group = groupById.get(placedIn.get(target));
    return group?.isPublic ? gateways.get(group.net) : undefined;
  };
  const allEdges = mergeEdges([...firewallEdges(f, inView, entryOf, groups), ...routeEdges(f, groupOfSubnet, groupById)]);
  // 「ネットワーク全体から許可」のように、枠（ネットワーク・サブネット層）から自分の中のリソースへの線は図にすると読めないので、
  // 線にはせずリソースの注記（受け付ける通信）にする
  const isAncestor = (a, b) => {
    for (let cur = parents[b]; cur; cur = parents[cur]) if (cur === a) return true;
    return false;
  };
  const edges = allEdges.filter((e) => !(e.kind === 'firewall' && isAncestor(e.source, e.target)));
  const notes = allEdges
    .filter((e) => e.kind === 'firewall' && isAncestor(e.source, e.target))
    .reduce((acc, e) => ({ ...acc, [e.target]: [...(acc[e.target] ?? []), { from: e.source, label: e.label }] }), {});
  const endpoints = edges.flatMap((e) => [e.source, e.target]);
  const extraNodes = endpoints.filter((id) => !inView.has(id));

  // 経路の事実が無いネットワークは public かどうかを言えないので、ただのサブネットにする
  const routed = new Set(f.relations('route-table').map((assoc) => groupById.get(groupOfSubnet.get(assoc.from))?.net));
  const groupNodes = groups.map((g) => ({
    id: g.id,
    ...(routed.has(g.net) ? { type: g.isPublic ? 'public-subnet' : 'private-subnet', kind: g.isPublic ? 'Public subnet' : 'Private subnet' } : { type: 'subnet', kind: 'Subnet' }),
    name: g.tier,
    category: 'group',
    summary: g.subnets.map((s) => s.az?.slice(-2)).join(' / '),
    attrs: { subnets: g.subnets },
    settings: [],
    address: null,
  }));

  return {
    groupNodes,
    notes,
    view: {
      nodes: [...new Set([...inView, ...extraNodes])],
      parents,
      edges,
    },
  };
}
