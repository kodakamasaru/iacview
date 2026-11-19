// 導出（NW 視点）: 正本の置き場所・ファイアウォール・経路の事実から、「どこに置かれていて」「どこからどこへ通信が許可されているか」を描く
//   - 配置   : 経路の行き先が同じサブネットを「サブネット層」にまとめ、リソースを入れる。経路の事実が無いネットワークではまとめない
//   - 通信   : ファイアウォールの規則の「参照元ファイアウォール → 対象ファイアウォール」を、それぞれのファイアウォールを持つリソース同士の矢印にする
//   - 経路   : ルートテーブルの route を「サブネット層 → インターネットの出入口 / NAT」の矢印にする
import { cidrRelation } from '../cidr.mjs';
import { portLabel } from '../labels.mjs';
import { publicSubnets } from '../facts/subnets.mjs';
import { CIDR, INTERNET_ID, isEverywhere } from '../schema.mjs';
import { edge, joinedBasis, mergeEdges } from './edges.mjs';
import { tierId } from './ids.mjs';

const NO_NETWORK = 'no-network';

const networkOf = (f, id) => f.out('in-network', id)[0]?.to;

/** 関係をつないで作った線の確度。書かれた事実どうしでも、つないだ時点で resolved */
const pathBasis = (relations) => joinedBasis([...relations, { basis: 'resolved' }]).basis;

// 層を分ける、経路の行き先の役割と呼び方。行き先がどれでもなければ内部
const ROUTE_LABEL = Object.freeze({ 'internet-gateway': 'インターネット', nat: 'NAT', none: '内部' });

/** サブネットの経路の行き先の役割の組 */
function routeRoles(f, subnet) {
  const roles = f.out('route-table', subnet.id).flatMap((table) => f.out('route', table.to).map((route) => f.roleOf(route.to))).filter((role) => role in ROUTE_LABEL);
  return roles.length ? [...new Set(roles)].sort() : ['none'];
}

/** 経路の事実があるネットワーク。無いものは public かどうかも、経路が同じかどうかも言えない */
const routedNetworks = (f) => new Set(f.relations('route-table').map((table) => networkOf(f, table.from) ?? NO_NETWORK));

function subnetGroupId(subnet, f, routed) {
  const net = networkOf(f, subnet.id) ?? NO_NETWORK;
  const routes = routed.has(net) ? routeRoles(f, subnet) : null;
  return { id: tierId(net, routes?.join('+') ?? subnet.id), net, routes };
}

/** 層の呼び方。経路の事実が無ければサブネットの名前 */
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

/**
 * ファイアウォールの規則の CIDR を、図のどこからの通信かに置き換える。
 *   ネットワークの CIDR そのもの → ネットワーク、サブネットの CIDR を含む → そのサブネット層、それ以外 → CIDR のノード
 */
function cidrSources(cidr, groups, f) {
  const vpcs = f.resourcesOfRole('network').filter((v) => v.values.cidr === cidr).map((v) => v.id);
  if (vpcs.length) return vpcs;
  const tiers = groups.filter((g) => g.subnets.some((s) => cidrRelation(cidr, [s.cidr]) === 'covers')).map((g) => g.id);
  return tiers.length ? tiers : [CIDR.of(cidr)];
}

/** ネットワークごとのインターネットの出入口（インターネットからの通信の入口） */
function gatewayOfNetwork(f) {
  return new Map(f.resourcesOfRole('internet-gateway').map((gateway) => [networkOf(f, gateway.id), gateway.id]));
}

/**
 * @param {(target: string) => { source: string, inside: boolean }} everywhereOf どこからでも（0.0.0.0/0 など）の許可が、図のどこから来る通信か。
 *   inside はネットワークの中からとして扱うとき（どこからでもの許可だったことが分かるよう、注記や線に CIDR を残す）
 * @returns 規則ごとの線（まとめる前）。CIDR から作った線は cidr を持ち、ネットワークの中からとして扱ったどこからでもの許可は everywhereInside を持つ
 */
function firewallEdges(f, inView, everywhereOf, groups) {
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
  // 経路の宛先のうち、サブネットの中にあるものが外への出口（NAT など）
  const exits = [...new Set(f.relations('route').map((route) => route.to))];
  const exitsIn = (group) => exits.filter((id) => f.out('in-subnet', id).some((s) => groupOfSubnet.get(s.to) === group));
  const fromSubnets = f.relations('route-table').flatMap((assoc) => {
    const group = groupOfSubnet.get(assoc.from);
    if (!group) return [];
    const table = assoc.to;
    const association = assoc.detail.association;
    return f.out('route', table).flatMap((route) => {
      const { cidr, via } = route.detail;
      // パブリックサブネットからインターネットの出入口へ外向きに出ていくのは出口のリソースなので、出口 → インターネットの出入口として描く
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
  const { groups, groupOfSubnet, routed } = buildGroups(f);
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
  // どこからでもの許可は、実際の経路どおりインターネットの出入口から入ってくる線にする。
  // ただし、抽出器がファイアウォールを通って届く経路（ネットワーク・公開エンドポイント）は無いと決めたもの（exposure が決まっている）は、
  // ネットワークの中からの許可として扱う（線にせず注記になる）。届くか決まらないもの（unknown）と、決めていない種類は線のまま残す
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
  // 「ネットワーク全体から許可」のように、枠（ネットワーク・サブネット層）から自分の中のリソースへの線は図にすると読めないので、
  // 線にはせずリソースの注記（受け付ける通信）にする。注記の文言と線のラベルは、線をまとめる前に規則ごとに決める
  const isAncestor = (a, b) => {
    for (let cur = parents[b]; cur; cur = parents[cur]) if (cur === a) return true;
    return false;
  };
  const ruleEdges = firewallEdges(f, inView, everywhereOf, groups);
  const ruleLabel = (e) => (e.everywhereInside ? `${e.cidr} ${e.labels[0]}` : e.labels[0]);
  const isNote = (e) => isAncestor(e.source, e.target);
  // 規則ごとの値（cidr・everywhereInside）は、まとめた線では意味が合わないので外す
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

  // 経路の事実が無いネットワークは public かどうかを言えないので、ただのサブネットにする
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
    // 枠（ネットワーク・サブネット層）を出どころとする許可（規則ごと、CIDR 付き）。枠の中のリソースからの通信が許可されているかを、依存の視点で使う
    frameEdges: ruleEdges.filter((e) => frameIds.has(e.source)),
    view: {
      nodes: [...new Set([...inView, ...extraNodes])],
      parents,
      edges,
    },
  };
}
