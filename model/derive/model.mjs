// 導出器: 依存関係の正本（facts）から、ビューア用のモデルを組み立てる。plan は見ない。
// モデルは「ノードの一覧」と「視点ごとの見え方（どのノードを出すか・親子関係・エッジ）」に分かれている。
// 同じノードがどの視点にも同じ ID で出てくるので、視点を切り替えても選択中のノードを追いかけられる。
import { INTERNET_ID, edge, mergeEdges } from '../common.mjs';
import { INDEX_SECTIONS, cloudOf, isDetached, mainDisplay, managedPurposesOf, policyUrlOf, principalKind, resourceDisplay, withDisplay, typeLabel } from './display.mjs';
import { lookup } from '../facts/lookup.mjs';
import { buildNetworkView, portLabel } from './network.mjs';
import { buildPermissionView } from './permission.mjs';
import { permissionTable } from './permissionTable.mjs';
import { baselinePurposes } from './grants.mjs';
import { buildDataView } from './dataflow.mjs';
import { buildUnifiedView } from './unified.mjs';
import { unresolvedReferences } from './unresolved.mjs';
import { indexFacets } from './indexFacets.mjs';

function resourceNode(r, prefix) {
  const { type, kind, category } = resourceDisplay(r);
  return {
    id: r.id,
    address: r.id,
    type,
    ...(r.role ? { role: r.role } : {}),
    summary: r.summary,
    settings: r.settings,
    kind,
    name: r.displayName.startsWith(prefix) ? r.displayName.slice(prefix.length) : r.displayName,
    fullName: r.displayName,
    category,
    attrs: r.attrs,
    related: r.related,
    uses: r.uses,
  };
}

/**
 * モジュールのロールが3つとも "worker" になる、のように同じ種類で名前が重なったら区別する。
 * 補う情報は、抽出器が渡す手がかり（nameHints）を前から順に見て、重なりが解消するものを使う。
 */
function disambiguate(nodes, f) {
  const keyOf = (n) => `${n.kind}|${n.name}`;
  const groups = Map.groupBy(nodes, keyOf);
  const hintsOf = (n) => f.resource(n.address).nameHints;
  const renamed = new Map(
    [...groups.values()]
      .filter((g) => g.length > 1 && g.every((n) => n.address))
      .flatMap((g) => {
        const level = [0, 1, 2].find((i) => new Set(g.map((n) => hintsOf(n)[i])).size === g.length) ?? 2;
        return g.map((n) => [n.id, `${n.name} (${hintsOf(n)[level] ?? hintsOf(n).at(-1)})`]);
      }),
  );
  return nodes.map((n) => (renamed.has(n.id) ? { ...n, name: renamed.get(n.id) } : n));
}

const EMPTY_REASON = Object.freeze({
  network: 'ネットワーク内のリソースなし',
  permission: '権限の定義なし',
  data: '依存なし',
  flow: '依存なし',
  deploy: 'デプロイの定義なし',
  index: 'リソースなし',
});

/** ノードが枠（Region / ネットワーク / サブネット）しかない視点は、空として理由を付ける */
function withEmptyReason(name, view, groupIds) {
  const hasContent = view.edges.length > 0 || view.nodes.some((id) => !groupIds.has(id));
  return hasContent ? view : { ...view, nodes: [], parents: {}, edges: [], empty: EMPTY_REASON[name] };
}

const EVERYWHERE = new Set(['0.0.0.0/0', '::/0']);

/** ファイアウォールの送信の許可を、リソースの設定欄に足す。読めないルールは隠さない */
function withEgress(node, f, nameOf) {
  const firewalls = f.resource(node.id) ? f.out('in-firewall', node.id).map((m) => m.to) : [];
  const rules = [node.id, ...firewalls].flatMap((id) => f.out('firewall-egress', id));
  if (rules.length === 0) return node;
  const place = ({ to, detail }) => (EVERYWHERE.has(detail.cidr) ? 'すべての宛先' : (detail.cidr ?? f.resource(to)?.displayName ?? nameOf(to)));
  const port = ({ protocol }, label) => (protocol === '-1' || protocol === 'all' ? '全ポート' : label);
  const text = (r) => (r.detail.unread ? '不明' : `${r.detail.access === 'deny' ? '拒否 ' : ''}${place(r)} ${port(r.detail.ports, portLabel(r.detail.ports))}`);
  return { ...node, settings: [...node.settings, { label: 'アウトバウンド', value: [...new Set(rules.map(text))].join(' / ') }] };
}

/** NW 視点で線にしなかった「枠の中からの許可」を、リソースの設定欄に足す */
function withNotes(node, notes, nameOf) {
  const list = notes[node.id];
  if (!list?.length) return node;
  const value = list.map((n) => `${nameOf(n.from)} → ${n.label}`).join(' / ');
  return { ...node, settings: [...node.settings, { label: 'インバウンド', value }] };
}

const REGION_PREFIX = 'region:';
const ACCOUNT_PREFIX = 'account:';
const DEFAULT_ACCOUNT = 'default';

function accountNode(account, known, aliases, { facets: { accountKind, labels } }) {
  const alias = aliases[account];
  const name = !known ? `既定の${labels.account}` : alias && alias !== account ? `${alias} (${account})` : account;
  return { id: `${ACCOUNT_PREFIX}${account}`, type: 'account', kind: accountKind, name, category: 'group', summary: '', settings: [], attrs: {}, related: [], address: null };
}

function regionNode(id, region) {
  return { id, type: 'region', kind: 'Region', name: region, category: 'group', summary: '', settings: [], attrs: {}, related: [], address: null };
}

/** データフロー視点では、ネットワーク内のリソースはネットワークの枠に、それ以外の リソースは Region の枠に入れる */
function dataParents(f, view, network, regionIdOf, primaryRegionId, nodeIds) {
  const networkOf = (id) => {
    for (let cur = network.parents[id]; cur; cur = network.parents[cur]) if (f.roleOf(cur) === 'network') return cur;
    return null;
  };
  const entries = view.nodes.filter((id) => nodeIds.has(id)).map((id) => [id, networkOf(id) ?? regionIdOf(id)]);
  const vpcs = [...new Set(entries.map(([, p]) => p).filter((p) => !p.startsWith(REGION_PREFIX)))];
  const regions = entries.map(([, p]) => p).filter((p) => p.startsWith(REGION_PREFIX));
  return {
    ...view,
    nodes: [...new Set([primaryRegionId, ...regions, ...vpcs.map(regionIdOf), ...vpcs, ...view.nodes])],
    parents: Object.fromEntries([...entries, ...vpcs.map((v) => [v, regionIdOf(v)])]),
  };
}

/**
 * デプロイの視点: 成果物が本番へ届く順（ビルド → イメージ → タスク定義 → 動くもの）。
 * 線は、デプロイのためのものが始点の依存と、使う側 → 成果物の事実を逆向きにしたもの。
 * 実行するものがイメージの置き場所を読む依存はイメージの事実の言い換えなので描かない
 */
function buildDeployView(f, data, shownIds) {
  const isDelivery = (id) => f.roleOf(id) === 'delivery';
  const repos = new Set(f.relations('uses-image').map((r) => r.to));
  const dependencies = data.edges.filter((e) => e.source !== INTERNET_ID && (isDelivery(e.source) || (isDelivery(e.target) && !repos.has(e.target))));
  const artifact = (r, label) => edge({ source: r.to, target: r.from, kind: 'deploy', labels: [label], basis: r.basis, via: [r.id], evidence: r.evidence });
  const artifacts = mergeEdges([...f.relations('uses-image').map((r) => artifact(r, 'イメージ')), ...f.relations('uses-task-definition').map((r) => artifact(r, 'タスク定義'))]);
  const edges = [...dependencies, ...artifacts].filter((e) => shownIds.has(e.source) && shownIds.has(e.target));
  return { nodes: [...new Set([...[...shownIds].filter(isDelivery), ...edges.flatMap((e) => [e.source, e.target])])], parents: {}, edges };
}

/** 索引の既定の並び: 機能の順に、同じサービスの種類を隣に */
function sortedForIndex(nodes) {
  const rank = new Map(INDEX_SECTIONS.map((s, i) => [s.key, i]));
  const keyOf = (n) => [n.family ?? n.kind, n.kind, n.name];
  return nodes.toSorted((a, b) => rank.get(a.section) - rank.get(b.section) || keyOf(a).map((k, i) => k.localeCompare(keyOf(b)[i])).find(Boolean) || 0);
}

/** リソースではないがエッジの端点として出てくるノード（インターネット、サービスプリンシパルなど） */
function syntheticNode(id, main) {
  const base = { summary: '', settings: [], attrs: {}, related: [], category: 'external' };
  if (id === INTERNET_ID) return { ...base, id, type: 'internet', kind: 'Internet', name: 'Internet' };
  if (id === 'any:*') return { ...base, id, type: 'wildcard', kind: 'Wildcard', name: '全リソース', category: 'security' };
  if (id.startsWith('principal:')) return { ...base, id, type: 'principal', kind: principalKind(id.slice('principal:'.length)), name: id.slice('principal:'.length) };
  if (id.startsWith('cidr:')) return { ...base, id, type: 'cidr', kind: 'CIDR', name: id.slice('cidr:'.length) };
  if (id.startsWith('all:')) {
    const service = id.slice('all:'.length);
    const label = main.serviceName?.(service) ?? service;
    return { ...base, id, type: 'all-scope', kind: service === '*' ? 'すべてのサービス' : label, name: service === '*' ? 'すべてのサービス' : `すべての ${label}`, category: 'security' };
  }
  if (id.startsWith('preset:')) return { ...base, id, type: 'preset', kind: '定義済みの権限', name: id.slice('preset:'.length), category: 'security' };
  return null;
}

/**
 * @param {object} facts extract/facts.mjs の extractFacts() が作る正本
 * @param {object[]} [findings] evaluate/evaluate.mjs の evaluate() の指摘（評価は任意）。判定はせず、そのままビューアに渡す
 */
export function deriveModel(facts, findings = []) {
  const f = lookup(facts);
  const { region, prefix } = facts.meta;
  const nodeResources = facts.resources.filter((r) => r.node);
  const nodeIds = new Set(nodeResources.map((r) => r.id));
  const main = mainDisplay(nodeResources.map((r) => r.type));
  // サービスが使うタスク定義は、デプロイの視点と索引にだけ出す
  const shownResources = facts.resources.filter((r) => r.node || (r.managed && r.role === 'delivery'));
  // アカウントの読めないリソースは、クラウドが違えば同じアカウントに入らないので別の枠にする
  // SaaS はクラウドの外にあるので、クラウドのアカウントの数や枠を変えない
  const placedResources = nodeResources.filter((r) => !isDetached(r.type));
  const framedResources = placedResources.length ? placedResources : nodeResources;
  const multiCloud = new Set(framedResources.map((r) => cloudOf(r.type))).size > 1;
  const accountOf = (r) => r.account ?? (multiCloud ? `${DEFAULT_ACCOUNT}:${cloudOf(r.type)}` : DEFAULT_ACCOUNT);
  const cloudAccounts = [...new Set(framedResources.map(accountOf))];
  const multiAccount = cloudAccounts.length > 1;
  const accounts = multiAccount ? [...new Set(nodeResources.map(accountOf))] : cloudAccounts;
  // アカウントが複数なら、同じリージョンでもアカウントごとに別の枠にする
  const regionKey = (account, name) => (multiAccount ? `${REGION_PREFIX}${account}:${name}` : `${REGION_PREFIX}${name}`);
  // 主リージョンは最も多いクラウドのものなので、枠もそのクラウドのアカウントに置く
  const mainNode = nodeResources.find((r) => cloudOf(r.type) === main.name);
  const primaryAccount = accounts.includes(DEFAULT_ACCOUNT) ? DEFAULT_ACCOUNT : mainNode ? accountOf(mainNode) : accounts[0];
  const regionId = regionKey(primaryAccount, region);
  // リージョンの分からないリソースとグローバルなサービスは、自分のクラウドの主リージョンの枠に置く
  const regionNameOf = (r) => r.region ?? r.primaryRegion ?? region;
  const regionIdOf = (id) => {
    const r = f.resource(id);
    return r ? regionKey(accountOf(r), regionNameOf(r)) : regionId;
  };
  const regionFrames = [
    { id: regionId, name: region, account: primaryAccount },
    ...nodeResources.map((r) => ({ id: regionIdOf(r.id), name: regionNameOf(r), account: accountOf(r) })),
  ].filter((frame, i, all) => all.findIndex((x) => x.id === frame.id) === i);
  const accountIdOfRegion = new Map(regionFrames.map((frame) => [frame.id, `${ACCOUNT_PREFIX}${frame.account}`]));
  /** 枠の入れ子の一番外にアカウントを足す */
  const withAccounts = (view) => {
    if (!multiAccount) return view;
    const regions = view.nodes.filter((id) => accountIdOfRegion.has(id));
    return {
      ...view,
      nodes: [...new Set(regions.map((id) => accountIdOfRegion.get(id))), ...view.nodes],
      parents: { ...view.parents, ...Object.fromEntries(regions.map((id) => [id, accountIdOfRegion.get(id)])) },
    };
  };

  const { groupNodes, notes, view: network } = buildNetworkView(f, nodeIds, regionIdOf, regionId);
  const permission = buildPermissionView(f, nodeIds);
  const data = dataParents(f, buildDataView(f, nodeIds, network.edges), network, regionIdOf, regionId, nodeIds);

  // 処理フロー: 実行時にリクエストが通るリソースの依存の線だけを、枠なしで出す
  const offPath = (id) => id === INTERNET_ID || f.resource(id)?.offPath === true;
  const flowEdges = data.edges.filter((e) => !offPath(e.source) && !offPath(e.target));
  const flow = { nodes: [...new Set(flowEdges.flatMap((e) => [e.source, e.target]))], parents: {}, edges: flowEdges };
  const deploy = buildDeployView(f, data, new Set(shownResources.map((r) => r.id)));
  const index = { nodes: shownResources.map((r) => r.id), parents: {}, edges: [] };

  // 枠など、リソースではないノードの持ち主。呼び方とアイコンは、持ち主のクラウドで決める（複数のクラウドが混ざっても、ノードごとに決まる）
  const grantors = permission.edges.flatMap((e) => [e.source, ...e.evidence.map((ev) => ev.address)].map(f.resource).filter(Boolean).map((r) => ({ id: e.target, r })));
  const ownedBy = new Map([
    ...Map.groupBy(nodeResources, (r) => `${ACCOUNT_PREFIX}${accountOf(r)}`),
    ...Map.groupBy(nodeResources, (r) => regionIdOf(r.id)),
    ...groupNodes.map((g) => [g.id, g.attrs.subnets.map((s) => f.resource(s.address))]),
    ...[...Map.groupBy(grantors, (g) => g.id)].map(([id, list]) => [id, list.map((g) => g.r)]),
  ]);
  const displayFor = (id) => mainDisplay((ownedBy.get(id) ?? []).map((r) => r.type), main);

  const groupIds = new Set([...regionFrames.map((frame) => frame.id), ...groupNodes.map((g) => g.id), ...[...nodeIds].filter((id) => f.roleOf(id) === 'network')]);
  const views = Object.fromEntries(Object.entries({ index, network, permission, data, flow, deploy }).map(([name, v]) => [name, withEmptyReason(name, v, groupIds)]));
  const referenced = new Set(Object.values(views).flatMap((v) => v.nodes));
  const synthetic = [...referenced]
    .filter((id) => !nodeIds.has(id) && !id.startsWith('tier:') && !id.startsWith(REGION_PREFIX))
    .map((id) => syntheticNode(id, main))
    .filter(Boolean);

  const nodes = (() => {
    const all = disambiguate([...shownResources.map((r) => resourceNode(r, prefix)), ...(multiAccount ? accounts.map((a) => accountNode(a, nodeResources.some((r) => r.account === a), facts.meta.accounts ?? {}, displayFor(`${ACCOUNT_PREFIX}${a}`))) : []), ...regionFrames.map((frame) => regionNode(frame.id, frame.name)), ...groupNodes, ...synthetic], f);
    const byId = new Map(all.map((n) => [n.id, n]));
    const nameOf = (id) => {
      const n = byId.get(id);
      return n ? `${n.kind} ${n.name}` : id;
    };
    // サービスがタスク定義を通して使うイメージは、デプロイの視点で描いている
    const images = f.relations('uses-task-definition').flatMap((t) => f.out('uses-image', t.to).map((i) => ({ source: t.from, target: i.to })));
    const unresolved = unresolvedReferences(f, nodeIds, [...data.edges, ...deploy.edges, ...images]);
    // 参照しているが個別の許可が見つからない相手（理由付き）。線にはせず、詳細パネルに出す
    const withUnresolved = (n) => (unresolved.has(n.id) ? { ...n, unresolvedReferences: unresolved.get(n.id) } : n);
    return all.map((n) => withUnresolved(withEgress(withNotes(n, notes, nameOf), f, nameOf)));
  })();

  // まとめ方（ファイアウォール・ロール）に使う、ノードごとのファイアウォールとロールの名前
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const nameOf = (address) => nodeById.get(address)?.name ?? f.resource(address)?.values?.name ?? address;
  const facets = {
    firewalls: Object.fromEntries([...nodeIds].map((id) => [id, f.out('in-firewall', id).map((r) => nameOf(r.to))]).filter(([, firewalls]) => firewalls.length)),
    roles: f.relations('runs-as').reduce((acc, b) => ({ ...acc, [b.from]: [...new Set([...(acc[b.from] ?? []), nameOf(b.to)])] }), {}),
    // 全リソース許可の行き先を決めるのに使う、ノードごとのサービス名
    services: Object.fromEntries(nodeResources.filter((r) => r.service).map((r) => [r.id, r.service])),
    regionOf: regionIdOf,
  };
  const { extraNodes, ...builtUnified } = buildUnifiedView(views, nodes.filter((n) => n.type !== 'account'), regionId, facets);
  const unsupported = Object.entries(facts.meta.unsupported ?? {}).map(([type, count]) => `${type} ${count} 件`).join('、');
  // 読めなかったものがあって図が空なら、問題が無いのではなく未対応だと示す
  const unified = nodeResources.length === 0 && unsupported ? { ...builtUnified, nodes: [], parents: {}, edges: [], empty: `未対応のリソース（${unsupported}）` } : builtUnified;
  const displayed = [...nodes, ...extraNodes].map((n) => withDisplay(n, displayFor(n.id)));
  const indexNodes = sortedForIndex(displayed.filter((n) => views.index.nodes.includes(n.id)));
  const facetsOf = indexFacets(indexNodes, {
    ...main.facets,
    sections: INDEX_SECTIONS,
    isNetwork: (id) => f.roleOf(id) === 'network',
    parents: network.parents,
    nameOf,
    regionOf: (id) => nameOf(regionIdOf(id)),
    accountOf: (id) => nameOf(accountIdOfRegion.get(regionIdOf(id))),
    firewalls: facets.firewalls,
    roles: facets.roles,
    findings,
  });
  const relationById = new Map(['grant', 'resource-policy'].flatMap((type) => f.relations(type)).map((r) => [r.id, r]));
  const table = permissionTable(views.permission, {
    kindOf: (id) => nodeById.get(id)?.kind ?? id,
    relationOf: (id) => relationById.get(id),
    trustedBy: (id) => f.resource(id)?.attrs?.trustedBy ?? [],
    assumable: (id) => f.resource(id)?.attrs?.trustedBy !== undefined,
    serviceOf: (id) => f.resource(id)?.service,
    baselineOf: (role) => baselinePurposes(f, role),
    grants: f.relations('grant'),
    resourceIds: displayed.filter((n) => f.resource(n.id)).map((n) => n.id),
    nameOf,
    policyName: (address) => facts.configs?.[address]?.name ?? nameOf(address),
    policyUrl: policyUrlOf,
    purposesOf: managedPurposesOf,
  });
  return {
    meta: { prefix, region, generatedFrom: facts.meta.generatedFrom, toolVersion: facts.meta.toolVersion, unsupported: facts.meta.unsupported, unreadModules: facts.meta.unreadModules ?? [] },
    nodes: displayed,
    sources: facts.sources,
    sourceAliases: facts.sourceAliases,
    configs: Object.fromEntries(Object.entries(facts.configs ?? {}).map(([address, c]) => [address, { ...c, kind: typeLabel(c.type) }])),
    findings,
    views: Object.fromEntries(Object.entries({ ...views, unified, permission: { ...views.permission, table }, index: { ...views.index, nodes: indexNodes.map((n) => n.id), facets: facetsOf } }).map(([name, v]) => [name, withAccounts(v)])),
  };
}
