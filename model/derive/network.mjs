// 導出（NW 視点）: 正本の置き場所・SG・経路の事実から、「どこに置かれていて」「どこからどこへ通信が許可されているか」を描く
//   - 配置   : サブネットを Tier タグ（無ければ名前から AZ を落としたもの）で「サブネット層」にまとめ、リソースを入れる
//   - 通信   : SG ルールの「参照元 SG → 対象 SG」を、それぞれの SG を持つリソース同士の矢印にする
//   - 経路   : ルートテーブルの route を「サブネット層 → IGW / NAT」の矢印にする
import { INTERNET_ID, edge, mergeEdges } from '../catalog.mjs';

// サブネットの名前の末尾の AZ（private_1a、public-c、app_az1 など）。同じ役割の AZ 違いを1つの層にまとめるのに使う
const AZ_SUFFIX = /[_-](?:\d?[a-f]|az\d+)$/i;

function portLabel({ protocol, from, to }) {
  if (protocol === '-1' || protocol === 'all') return 'all';
  return from === to ? `${protocol}/${from}` : `${protocol}/${from}-${to}`;
}

const vpcOf = (f, id) => f.out('in-vpc', id)[0]?.to;

function subnetGroupId(subnet, f) {
  const vpc = vpcOf(f, subnet.id) ?? 'novpc';
  const tier = subnet.values.tags?.Tier ?? subnet.name.replace(AZ_SUFFIX, '');
  return { id: `tier:${vpc}:${tier}`, vpc, tier };
}

/** IGW へのルートを持つルートテーブルを使うサブネット = パブリックサブネット */
function publicSubnets(f) {
  const routesToIgw = (table) => f.out('route', table).some((route) => f.typeOf(route.to) === 'aws_internet_gateway');
  return new Set(f.relations('route-table').filter((rt) => routesToIgw(rt.to)).map((rt) => rt.from));
}

function buildGroups(f) {
  const subnets = f.resourcesOfType('aws_subnet');
  const isPublic = publicSubnets(f);
  const groups = subnets.reduce((acc, s) => {
    const { id, vpc, tier } = subnetGroupId(s, f);
    const info = { address: s.id, name: s.values.tags?.Name ?? s.name, cidr: s.values.cidr_block, az: s.values.availability_zone };
    const prev = acc.get(id) ?? { id, vpc, tier, subnets: [], isPublic: false };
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
 * SG ルールの CIDR を、図のどこからの通信かに置き換える。
 *   VPC の CIDR そのもの → VPC、サブネットの CIDR を含む → そのサブネット層、それ以外 → CIDR のノード
 */
function cidrSources(cidr, groups, f) {
  const vpcs = f.resourcesOfType('aws_vpc').filter((v) => v.values.cidr_block === cidr).map((v) => v.id);
  if (vpcs.length) return vpcs;
  const tiers = groups.filter((g) => g.subnets.some((s) => contains(cidr, s.cidr))).map((g) => g.id);
  return tiers.length ? tiers : [`cidr:${cidr}`];
}

/** VPC ごとの Internet Gateway（インターネットからの通信の入口） */
function igwOfVpc(f) {
  return new Map(f.resourcesOfType('aws_internet_gateway').map((igw) => [vpcOf(f, igw.id), igw.id]));
}

function sgEdges(f, inView, entryOf, groups) {
  const membership = [...inView].flatMap((id) => (f.resource(id) ? f.out('has-sg', id) : []));
  const members = Map.groupBy(membership, (m) => m.to);
  const membersOf = (sg) => members.get(sg) ?? [];

  // 1つのルールが複数の SG・CIDR を許可していることがあるので、ルールごとにまとめて辿る
  const rules = Map.groupBy(f.relations('sg-ingress'), (r) => r.detail.rule);
  return [...rules.values()].flatMap((allows) => {
    const { ports } = allows[0].detail;
    const evidence = allows[0].evidence.map((ev) => ({ text: `SG ルール ${portLabel(ports)}`, address: ev.address }));
    return membersOf(allows[0].to).flatMap((targetMember) => {
      const target = targetMember.from;
      // 0.0.0.0/0 からの許可は、実際の経路どおり Internet Gateway から入ってくる線にする
      const internet = entryOf(target) ?? INTERNET_ID;
      const sources = allows.flatMap((allow) => {
        const via = [allow.id, targetMember.id];
        if (allow.detail.cidr === undefined) return membersOf(allow.from).map((m) => ({ source: m.from, via: [...via, m.id] }));
        const cidr = allow.detail.cidr;
        return (cidr === '0.0.0.0/0' ? [internet] : cidrSources(cidr, groups, f)).map((source) => ({ source, via }));
      });
      return sources
        .filter(({ source }) => source !== target)
        .map(({ source, via }) => edge({ source, target, kind: 'sg', labels: [portLabel(ports)], basis: 'resolved', via, evidence }));
    });
  });
}

function routeEdges(f, groupOfSubnet, groupById) {
  // NAT Gateway と、NAT インスタンス（送信元/送信先チェックを外した EC2）
  const nats = [...f.resourcesOfType('aws_nat_gateway'), ...f.resourcesOfType('aws_instance').filter((i) => i.values.source_dest_check === false)];
  const natsIn = (group) => nats.filter((nat) => f.out('in-subnet', nat.id).some((s) => groupOfSubnet.get(s.to) === group)).map((nat) => nat.id);
  const fromSubnets = f.relations('route-table').flatMap((assoc) => {
    const group = groupOfSubnet.get(assoc.from);
    if (!group) return [];
    const table = assoc.to;
    const association = assoc.detail.association;
    return f.out('route', table).flatMap((route) => {
      const { cidr, via } = route.detail;
      // パブリックサブネットから IGW へ外向きに出ていくのは NAT Gateway なので、NAT → IGW として描く
      const isIgw = f.typeOf(route.to) === 'aws_internet_gateway';
      const sources = isIgw && groupById.get(group)?.isPublic ? natsIn(group) : [group];
      return sources.map((source) =>
        edge({
          source,
          target: route.to,
          kind: 'route',
          labels: [cidr ?? 'route'],
          basis: 'resolved',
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
  const igwToInternet = f.resourcesOfType('aws_internet_gateway').map((igw) =>
    edge({ source: INTERNET_ID, target: igw.id, kind: 'route', labels: [], basis: 'resolved', bidirectional: true, evidence: [{ text: 'Internet Gateway', address: igw.id }] }),
  );
  return [...fromSubnets, ...igwToInternet];
}

/** リソースを入れる枠。サブネット層 > VPC（サブネットが無く VPC に属するもの、SG の VPC）の順に決める */
function placementOf(f, id, groupOfSubnet, groups) {
  const groupIds = [...new Set(f.out('in-subnet', id).map((s) => groupOfSubnet.get(s.to)))].filter(Boolean);
  if (groupIds.length === 1) return groupIds[0];
  if (groupIds.length > 1) return groups.find((g) => g.id === groupIds[0]).vpc;
  // サブネットを持たないが VPC に属するもの（IGW、ゲートウェイ型の VPC エンドポイントなど）は VPC の枠に入れる。
  // サブネットの指定は無いが SG は付いているものは、SG が属する VPC に入れる
  if (f.typeOf(id) === 'aws_vpc') return null;
  return vpcOf(f, id) ?? f.out('has-sg', id).map((sg) => vpcOf(f, sg.to)).find(Boolean) ?? null;
}

/**
 * @param {ReturnType<import('./lookup.mjs').lookup>} f 正本の索引
 * @param {Set<string>} nodeIds 図に出すリソースのアドレス
 */
export function buildNetworkView(f, nodeIds, regionIdOf, primaryRegionId) {
  const { groups, groupOfSubnet } = buildGroups(f);
  const igws = igwOfVpc(f);
  const groupById = new Map(groups.map((g) => [g.id, g]));

  const placed = [...nodeIds].map((id) => [id, placementOf(f, id, groupOfSubnet, groups)]).filter(([, parent]) => parent !== null);

  const vpcIds = [...nodeIds].filter((id) => f.typeOf(id) === 'aws_vpc');
  const parents = Object.fromEntries([...placed, ...groups.map((g) => [g.id, g.vpc]), ...vpcIds.map((v) => [v, regionIdOf(v)])]);
  const inView = new Set([primaryRegionId, ...vpcIds.map(regionIdOf), ...vpcIds, ...groups.map((g) => g.id), ...placed.map(([id]) => id)]);

  const placedIn = new Map(placed);
  const entryOf = (target) => {
    const group = groupById.get(placedIn.get(target));
    return group?.isPublic ? igws.get(group.vpc) : undefined;
  };
  const allEdges = mergeEdges([...sgEdges(f, inView, entryOf, groups), ...routeEdges(f, groupOfSubnet, groupById)]);
  // 「VPC 全体から許可」のように、枠（VPC・サブネット層）から自分の中のリソースへの線は図にすると読めないので、
  // 線にはせずリソースの注記（受け付ける通信）にする
  const isAncestor = (a, b) => {
    for (let cur = parents[b]; cur; cur = parents[cur]) if (cur === a) return true;
    return false;
  };
  const edges = allEdges.filter((e) => !(e.kind === 'sg' && isAncestor(e.source, e.target)));
  const notes = allEdges
    .filter((e) => e.kind === 'sg' && isAncestor(e.source, e.target))
    .reduce((acc, e) => ({ ...acc, [e.target]: [...(acc[e.target] ?? []), { from: e.source, label: e.label }] }), {});
  const endpoints = edges.flatMap((e) => [e.source, e.target]);
  const extraNodes = endpoints.filter((id) => !inView.has(id));

  const groupNodes = groups.map((g) => ({
    id: g.id,
    type: g.isPublic ? 'public-subnet' : 'private-subnet',
    kind: g.isPublic ? 'Public subnet' : 'Private subnet',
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
