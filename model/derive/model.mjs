// 導出器: 依存関係の正本（facts）から、ビューア用のモデルを組み立てる。plan は見ない。
// モデルは「ノードの一覧」と「視点ごとの見え方（どのノードを出すか・親子関係・エッジ）」に分かれている。
// 同じノードがどの視点にも同じ ID で出てくるので、視点を切り替えても選択中のノードを追いかけられる。
import { CATALOG, INTERNET_ID } from '../catalog.mjs';
import { lookup } from './lookup.mjs';
import { buildNetworkView } from './network.mjs';
import { buildIamView } from './iam.mjs';
import { buildDataView } from './dataflow.mjs';
import { buildUnifiedView } from './unified.mjs';
import { unresolvedReferences } from './unresolved.mjs';

function resourceNode(r, prefix) {
  const { kind, category } = CATALOG[r.type];
  const isNlb = r.type === 'aws_lb' && r.values.load_balancer_type === 'network';
  return {
    id: r.id,
    address: r.id,
    type: r.type === 'aws_lb' ? `aws_lb.${r.values.load_balancer_type ?? 'application'}` : r.type,
    summary: r.summary,
    settings: r.settings,
    kind: isNlb ? 'NLB' : kind,
    name: r.displayName.startsWith(prefix) ? r.displayName.slice(prefix.length) : r.displayName,
    fullName: r.displayName,
    category,
    attrs: r.attrs,
    related: r.related,
  };
}

/**
 * モジュールのロールが3つとも "fargate" になる、のように同じ種類で名前が重なったら区別する。
 * 補う情報は、インスタンスのキー → モジュール名 → ブロック名の順に、重なりが解消するものを使う。
 */
function disambiguate(nodes, f) {
  const keyOf = (n) => `${n.kind}|${n.name}`;
  const groups = Map.groupBy(nodes, keyOf);
  const hintsOf = (n) => {
    const r = f.resource(n.address);
    const key = n.address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
    return [key?.[1] ?? key?.[2], r.modulePath.split('.').filter((p) => p !== 'module').at(-1), r.name].filter(Boolean);
  };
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
  network: 'VPC 内のリソースなし（VPC は別スタックの可能性）',
  iam: 'IAM ロール・リソースベースポリシーなし',
  data: '依存なし',
});

/** ノードが枠（Region / VPC / サブネット）しかない視点は、空として理由を付ける */
function withEmptyReason(name, view, groupIds) {
  const hasContent = view.nodes.some((id) => !groupIds.has(id));
  return hasContent ? view : { ...view, nodes: [], parents: {}, edges: [], empty: EMPTY_REASON[name] };
}

/** NW 視点で線にしなかった「枠の中からの許可」を、リソースの設定欄に足す */
function withNotes(node, notes, nameOf) {
  const list = notes[node.id];
  if (!list?.length) return node;
  const value = list.map((n) => `${nameOf(n.from)} → ${n.label}`).join(' / ');
  return { ...node, settings: [...node.settings, { label: 'インバウンド', value }] };
}

function regionNode(id, region) {
  return { id, type: 'region', kind: 'Region', name: region, category: 'group', summary: '', settings: [], attrs: {}, related: [], address: null };
}

/** データフロー視点では、VPC 内のリソースは VPC の枠に、それ以外の AWS リソースは Region の枠に入れる */
function dataParents(view, network, regionId, nodeIds) {
  const vpcOf = (id) => {
    for (let cur = network.parents[id]; cur; cur = network.parents[cur]) if (cur.startsWith('aws_vpc.')) return cur;
    return null;
  };
  const entries = view.nodes.filter((id) => nodeIds.has(id)).map((id) => [id, vpcOf(id) ?? regionId]);
  const vpcs = [...new Set(entries.map(([, p]) => p).filter((p) => p !== regionId))];
  return {
    ...view,
    nodes: [...new Set([regionId, ...vpcs, ...view.nodes])],
    parents: Object.fromEntries([...entries, ...vpcs.map((v) => [v, regionId])]),
  };
}

/** リソースではないがエッジの端点として出てくるノード（インターネット、サービスプリンシパルなど） */
function syntheticNode(id) {
  const base = { summary: '', settings: [], attrs: {}, related: [], category: 'external' };
  if (id === INTERNET_ID) return { ...base, id, type: 'internet', kind: 'Internet', name: 'Internet' };
  if (id === 'any:*') return { ...base, id, type: 'wildcard', kind: 'Wildcard', name: 'Resource: *', category: 'warning' };
  if (id.startsWith('principal:')) return { ...base, id, type: 'principal', kind: 'Service Principal', name: id.slice('principal:'.length) };
  if (id.startsWith('cidr:')) return { ...base, id, type: 'cidr', kind: 'CIDR', name: id.slice('cidr:'.length) };
  if (id.startsWith('all:')) {
    const service = id.slice('all:'.length);
    return { ...base, id, type: 'all-scope', kind: 'Resource: *', name: service === '*' ? 'AWS 全体' : `${service} 全体`, category: 'security' };
  }
  if (id.startsWith('managed:')) return { ...base, id, type: 'managed-policy', kind: 'AWS 管理ポリシー', name: id.slice('managed:'.length), category: 'security' };
  return null;
}

/**
 * @param {object} facts extract/facts.mjs の extractFacts() が作る正本
 */
export function deriveModel(facts) {
  const f = lookup(facts);
  const { region, prefix } = facts.meta;
  const nodeResources = facts.resources.filter((r) => r.node);
  const nodeIds = new Set(nodeResources.map((r) => r.id));
  const regionId = `region:${region}`;

  const { groupNodes, notes, view: network } = buildNetworkView(f, nodeIds, regionId);
  const iam = buildIamView(f, nodeIds);
  const data = dataParents(buildDataView(f, nodeIds, network.edges), network, regionId, nodeIds);

  const groupIds = new Set([regionId, ...groupNodes.map((g) => g.id), ...[...nodeIds].filter((id) => f.typeOf(id) === 'aws_vpc')]);
  const views = Object.fromEntries(Object.entries({ network, iam, data }).map(([name, v]) => [name, withEmptyReason(name, v, groupIds)]));
  const referenced = new Set(Object.values(views).flatMap((v) => v.nodes));
  const synthetic = [...referenced]
    .filter((id) => !nodeIds.has(id) && !id.startsWith('tier:') && id !== regionId)
    .map(syntheticNode)
    .filter(Boolean);

  const nodes = (() => {
    const all = disambiguate([...nodeResources.map((r) => resourceNode(r, prefix)), regionNode(regionId, region), ...groupNodes, ...synthetic], f);
    const byId = new Map(all.map((n) => [n.id, n]));
    const nameOf = (id) => {
      const n = byId.get(id);
      return n ? `${n.kind} ${n.name}` : id;
    };
    const unresolved = unresolvedReferences(f, nodeIds, data.edges);
    // 参照しているが個別の許可が見つからない相手（理由付き）。線にはせず、詳細パネルに出す
    const withUnresolved = (n) => (unresolved.has(n.id) ? { ...n, unresolvedReferences: unresolved.get(n.id) } : n);
    return all.map((n) => withUnresolved(withNotes(n, notes, nameOf)));
  })();

  // まとめ方（SG・ロール）に使う、ノードごとの SG とロールの名前
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const nameOf = (address) => nodeById.get(address)?.name ?? f.resource(address)?.values?.name ?? address;
  const facets = {
    sgs: Object.fromEntries([...nodeIds].map((id) => [id, f.out('has-sg', id).map((r) => nameOf(r.to))]).filter(([, sgs]) => sgs.length)),
    roles: f.relations('assume').reduce((acc, b) => ({ ...acc, [b.from]: [...new Set([...(acc[b.from] ?? []), nameOf(b.to)])] }), {}),
    // 全リソース許可の行き先を決めるのに使う、ノードごとの IAM のサービス名
    services: Object.fromEntries(nodeResources.filter((r) => r.iamService).map((r) => [r.id, r.iamService])),
  };
  const { extraNodes, ...unified } = buildUnifiedView(views, nodes, regionId, facets);
  return {
    meta: { prefix, region, generatedFrom: facts.meta.generatedFrom, terraformVersion: facts.meta.terraformVersion },
    nodes: [...nodes, ...extraNodes],
    sources: facts.sources,
    views: { ...views, unified },
  };
}
