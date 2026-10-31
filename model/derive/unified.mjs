// 統合ビュー: 配置は1つにして、視点の違いは「線のレイヤー」で表す。
//   - 配置   : NW 視点の枠（Region / VPC / サブネット層）。VPC の外のリソースは Region の枠に入れる
//   - 線     : network（SG・経路）、data（データの流れ）、iam（権限）の3レイヤー
//   - 権限   : ロールはノードにせず、「ロールを使う側 → 許可された相手」の線に畳む（ロールとポリシーは根拠に残す）
// タブを切り替えても配置が変わらないので、同じリソースを探し直さなくてよい。

import { strongerBasis, weakerBasis } from '../catalog.mjs';

// ノードにしない種類（IAM の主体や管理ポリシー。権限の線の根拠として詳細パネルに出す）
const NOT_A_RESOURCE = new Set(['aws_iam_role', 'managed-policy', 'principal', 'wildcard']);

const isResource = (n) => n && !NOT_A_RESOURCE.has(n.type) && !n.id.startsWith('any:');
// 全リソース許可の行き先（サービス全体 / AWS 全体）。使われたものだけを置く
const isScope = (id) => id.startsWith('all:');

/** 「コンピュート → ロール」と「ロール → 相手」をつないで「コンピュート → 相手」にする */
function permissionEdges(iam, isKept) {
  const usersOf = iam.edges.filter((e) => e.kind === 'assume').reduce((acc, e) => acc.set(e.target, [...(acc.get(e.target) ?? []), e]), new Map());
  const viaRole = iam.edges
    .filter((e) => e.kind === 'allow')
    .flatMap((allow) =>
      (usersOf.get(allow.source) ?? []).map((assume) => ({
        ...allow,
        id: `perm:${assume.source}->${allow.target}`,
        source: assume.source,
        evidence: [...assume.evidence, ...allow.evidence],
        // 2つの事実をつないだ線なので、確度は不確かなほうに合わせる
        basis: weakerBasis(assume.basis, allow.basis),
        inferred: assume.inferred || allow.inferred,
        via: [...assume.via, ...allow.via],
      })),
    );
  const resourcePolicies = iam.edges.filter((e) => e.kind === 'resource-policy').map((e) => ({ ...e, id: `rp:${e.source}->${e.target}` }));
  // 同じ組（2つのロール経由など）はまとめる
  const merged = [...viaRole, ...resourcePolicies]
    .filter((e) => e.source !== e.target && isKept(e.source) && isKept(e.target))
    .reduce((acc, e) => {
      const prev = acc.get(e.id);
      return new Map(acc).set(
        e.id,
        prev
          ? {
              ...prev,
              evidence: [...prev.evidence, ...e.evidence],
              actions: [...new Set([...(prev.actions ?? []), ...(e.actions ?? [])])],
              basis: strongerBasis(prev.basis, e.basis),
              inferred: prev.inferred && e.inferred,
              via: [...new Set([...prev.via, ...e.via])],
            }
          : e,
      );
    }, new Map());
  return [...merged.values()].map((e) => ({ ...e, layer: 'iam' }));
}

/**
 * 全リソース許可: 「ロール → サービス全体」を「ロールを使う側 → そのサービスのリソース」に付け替える。
 * リソースは1本ずつではなく、種類の枠があれば枠にまとめる（線が集中しないように）。
 * 図に無いサービスと AWS 全体は行き先が描けないので線にしない（許可そのものは broadAccessOf が集める）
 * @param {(scope: string) => string[]} targetsOf サービス全体のノード ID → 線の行き先
 */
function broadEdges(iam, isKept, targetsOf, parents) {
  const usersOf = Map.groupBy(
    iam.edges.filter((e) => e.kind === 'assume' && isKept(e.source)),
    (e) => e.target,
  );
  const edges = iam.edges
    .filter((e) => e.kind === 'allow-broad')
    .flatMap((grant) =>
      (usersOf.get(grant.source) ?? []).flatMap((assume) =>
        targetsOf(grant.target)
          // 自分自身や、自分が入っている枠には引かない
          .filter((target) => target !== assume.source && parents[assume.source] !== target)
          .map((target) => ({
            ...grant,
            id: `broad:${assume.source}->${target}`,
            source: assume.source,
            target,
            // IAM 許可と同じレイヤー（線の太さだけ変える）
            layer: 'iam',
            basis: weakerBasis(assume.basis, grant.basis),
            inferred: assume.inferred || grant.inferred,
            via: [...assume.via, ...grant.via],
            evidence: [...assume.evidence, ...grant.evidence],
          })),
      ),
    );
  const merged = edges.reduce((acc, e) => {
    const prev = acc.get(e.id);
    const next = prev
      ? { ...prev, label: [...new Set([prev.label, e.label])].join(', '), via: [...new Set([...prev.via, ...e.via])], evidence: [...prev.evidence, ...e.evidence] }
      : e;
    return new Map(acc).set(e.id, next);
  }, new Map());
  return [...merged.values()];
}

/**
 * ノードごとの全リソース許可。線を引けたかどうかに関係なく、持っている許可をすべてサービス単位で集める
 * （自分が入っている枠のサービスへの許可は線にならないので、線からは集められない）
 * @returns {Record<string, Array<{ service: string, label: string, evidence: object[] }>>}
 */
function broadAccessOf(iam, isKept) {
  const usersOf = Map.groupBy(
    iam.edges.filter((e) => e.kind === 'assume' && isKept(e.source)),
    (e) => e.target,
  );
  const entries = iam.edges
    .filter((e) => e.kind === 'allow-broad')
    .flatMap((grant) => (usersOf.get(grant.source) ?? []).map((assume) => ({ source: assume.source, service: grant.target.slice('all:'.length), label: grant.label, evidence: [...assume.evidence, ...grant.evidence] })));
  const merged = Map.groupBy(entries, (e) => `${e.source}|${e.service}`);
  return [...merged.values()].reduce((acc, group) => {
    const { source, service } = group[0];
    const access = { service, label: [...new Set(group.map((e) => e.label))].join(', '), evidence: group.flatMap((e) => e.evidence) };
    return { ...acc, [source]: [...(acc[source] ?? []), access] };
  }, {});
}

/**
 * データの流れの線が、同じ2点間（向きは問わない）の権限・ネットワークの線の根拠（via）をすべて含んでいるなら、
 * その線は同じ事実を別の言い方で描いているだけなので、coveredBy にデータの流れの線の id を付ける。
 * ビューアは、データのレイヤーを出しているときは coveredBy の付いた線を描かない（線の数を減らす。根拠はデータの線に残る）
 */
function withCoverage(edges) {
  const pairOf = (e) => [e.source, e.target].sort().join('|');
  const dataByPair = Map.groupBy(
    edges.filter((e) => e.layer === 'data'),
    pairOf,
  );
  return edges.map((e) => {
    if (e.layer === 'data' || !e.via?.length) return e;
    const covering = (dataByPair.get(pairOf(e)) ?? []).filter((d) => e.via.every((v) => d.via?.includes(v)));
    return covering.length ? { ...e, coveredBy: covering.map((d) => d.id) } : e;
  });
}

// ---------- 並べ方 ----------
// レイアウトで見た目を整えるのではなく、インフラの構造の順に並べるだけにする。
//   枠       : 置き場所（VPC の外、サブネット層）> サービス（種類）
//   並び順   : 接続元（データの流れでつながる塊）> SG > ロール > 名前
// 整理されたインフラなら同じ流れ・同じ SG・同じロールのものが隣り合い、使い回しがあれば混ざって見える。

/** データの流れでつながる塊（union-find）の代表 */
function flowComponents(dataEdges, isMember) {
  const parent = new Map();
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const add = (x) => parent.has(x) || parent.set(x, x);
  dataEdges
    .filter((e) => isMember(e.source) && isMember(e.target))
    .forEach((e) => {
      add(e.source);
      add(e.target);
      const [a, b] = [find(e.source), find(e.target)].sort();
      if (a !== b) parent.set(b, a);
    });
  return new Map([...parent.keys()].map((x) => [x, find(x)]));
}

/**
 * 置き場所ごとに、同じ種類が2つ以上あれば種類の枠にまとめる。中身がすべてどの線にもつながらない枠は、最初は畳んでおく
 */
function serviceFrames(leaves, placement, byId, connected) {
  const frameOf = (id) => `svc:${placement[id]}:${byId.get(id).type}`;
  const byFrame = leaves.reduce((acc, id) => acc.set(frameOf(id), [...(acc.get(frameOf(id)) ?? []), id]), new Map());
  const kept = [...byFrame.entries()].filter(([, members]) => members.length > 1);
  const extraNodes = kept.map(([frame, members]) => {
    const sample = byId.get(members[0]);
    return { id: frame, type: sample.type, kind: sample.kind, name: `${members.length} 個`, category: sample.category, summary: '', attrs: {}, settings: [] };
  });
  const parents = Object.fromEntries(kept.flatMap(([frame, members]) => [...members.map((id) => [id, frame]), [frame, placement[members[0]]]]));
  const collapsed = kept.filter(([, members]) => members.every((id) => !connected.has(id))).map(([frame]) => frame);
  return { parents, extraNodes, collapsed };
}

/**
 * @param {{ network: object, iam: object, data: object }} views 各視点
 * @param {object[]} nodes モデルのノード
 * @param {string} regionId 主リージョンの枠のノード ID
 * @param {{ sgs?: Record<string, string[]>, roles?: Record<string, string[]>, regionOf?: (id: string) => string }} [facets]
 *   ノードごとの SG とロールの名前、ノードが属するリージョンの枠
 */
export function buildUnifiedView(views, nodes, regionId, facets = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Set(Object.values(views.network.parents));
  const isKept = (id) => id === 'internet' || groups.has(id) || isResource(byId.get(id));

  const iamEdges = permissionEdges(views.iam, isKept);
  const dataEdges = views.data.edges.filter((e) => isKept(e.source) && isKept(e.target)).map((e) => ({ ...e, layer: 'data' }));
  const edges = withCoverage([...views.network.edges.map((e) => ({ ...e, layer: 'network' })), ...dataEdges, ...iamEdges]);

  // 線のないリソース（ECR など）も構成図としては「ある」ことを見せたいので、すべて置く
  const baseNodes = [...new Set([...views.network.nodes, ...edges.flatMap((e) => [e.source, e.target]), ...nodes.map((n) => n.id)])].filter(
    (id) => isKept(id) && !isScope(id),
  );
  const regionOf = facets.regionOf ?? (() => regionId);
  const isRegion = (id) => id === regionId || id.startsWith('region:');
  const outsideVpc = baseNodes.filter((id) => !(id in views.network.parents) && !isRegion(id) && id !== 'internet' && !groups.has(id));
  const placement = { ...views.network.parents, ...Object.fromEntries(outsideVpc.map((id) => [id, regionOf(id)])) };
  const withRegion = [...new Set([...baseNodes, ...outsideVpc.map(regionOf)])];

  const connected = new Set(edges.flatMap((e) => [e.source, e.target]));
  const leaves = withRegion.filter((id) => id in placement && !groups.has(id) && !isRegion(id));
  const service = serviceFrames(leaves, placement, byId, connected);

  // 並び順のキー。塊に入らないもの（流れの無いもの）は後ろ
  const component = flowComponents(dataEdges, (id) => leaves.includes(id));
  const setKey = (names) => (names?.length ? [...names].sort().join(' + ') : '\uffff');
  const sortKey = (id) => [component.get(id) ?? '\uffff', setKey(facets.sgs?.[id]), setKey(facets.roles?.[id]), byId.get(id)?.name ?? id];
  const compare = (a, b) => {
    const [ka, kb] = [sortKey(a), sortKey(b)];
    const i = ka.findIndex((k, n) => k !== kb[n]);
    return i < 0 ? 0 : ka[i] < kb[i] ? -1 : 1;
  };
  const ordered = [...withRegion.filter((id) => !leaves.includes(id)), ...[...leaves].sort(compare)];

  // 全リソース許可の線。行き先のリソースは、種類の枠があれば枠にまとめる
  const parents = { ...placement, ...service.parents };
  const targetsOf = (scope) => {
    const name = scope.slice('all:'.length);
    const members = name === '*' ? [] : leaves.filter((id) => facets.services?.[id] === name);
    if (members.length === 0) return [scope];
    return [...new Set(members.map((id) => (parents[id]?.startsWith('svc:') ? parents[id] : id)))];
  };
  const broad = broadEdges(views.iam, isKept, targetsOf, parents);
  const broadAccess = broadAccessOf(views.iam, isKept);

  // extraNodes（サービスの枠）は model.nodes に足す。nodes の順番が並び順（ELK に入力順を尊重させる）
  return {
    nodes: [...ordered, ...service.extraNodes.map((n) => n.id)],
    parents,
    edges: [...edges, ...broad.filter((e) => !isScope(e.target))],
    broadAccess,
    collapsed: service.collapsed,
    extraNodes: service.extraNodes,
  };
}
