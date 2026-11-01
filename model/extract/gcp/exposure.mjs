// 抽出（公開の状態、GCP）: インターネットから届くかを、GCP の規則で解決して事実にする。
//   VM          : 外部アドレス（access_config）とファイアウォールの許可がそろった状態
//   データベース: 公開 IP と、承認済みネットワークの全開放
//   サーバーレス: ingress と、誰でも呼べる権限
//   クラスタ    : 制御プレーンの公開エンドポイントと、承認済みネットワーク
//   その他      : IAM で誰でも（allUsers）に付けた権限
// 良し悪しは決めない（evaluate/ が決める）。どれかが読めなければ unknown にする。
import { exprAt, refsOf, resourcesOfType, UNKNOWN, valueAt } from '../plan.mjs';
import { weakerBasis } from '../../common.mjs';
import { datasetPublicAccess, shapesOf } from './iam.mjs';
import { FORWARDING_RULES, listensExternally } from './loadbalancer.mjs';
import { hasFirewallPolicy, ruleApplies } from './network.mjs';

const EVERYWHERE = new Set(['0.0.0.0/0', '::/0']);
const isEverywhere = (cidr) => EVERYWHERE.has(cidr);

/** access_config があれば外部アドレスを持つ。テンプレートから作るものはテンプレートを読む */
function externalAddress(r, index) {
  const readable = shapesOf(r, index).filter((s) => s.values.network_interface || s.unknown?.network_interface);
  if (!readable.length) return null;
  const states = readable.flatMap((s) => (s.values.network_interface ?? [{}]).map((_, i) => {
    const access = valueAt(s, `network_interface.${i}.access_config`);
    return access === UNKNOWN ? null : (access?.length ?? 0) > 0;
  }));
  if (states.some((v) => v === true)) return true;
  return states.some((v) => v === null) ? null : false;
}

const covers = (deny, allow) => {
  if (deny.protocol === 'all') return true;
  return deny.protocol === allow.protocol && deny.from <= allow.from && allow.to <= deny.to;
};

/** 全開放のうち、より優先される拒否に隠れていない許可 */
function openPorts(member, rules) {
  const applying = rules.filter((rule) => ruleApplies(rule, member) && rule.sourceRanges.some(isEverywhere));
  const denies = applying.flatMap((rule) => rule.deny.map((port) => ({ port, priority: rule.priority })));
  return applying.flatMap((rule) =>
    rule.allow.filter((allow) => !denies.some((d) => d.priority <= rule.priority && covers(d.port, allow))).map((ports) => ({ ports, rule })),
  );
}

/** ネットワークのルールが plan にすべて出ているか。既定のネットワークや別の設定のネットワークは読めない */
const rulesAreComplete = (member, rules, index) =>
  member.networks.length > 0 && !hasFirewallPolicy(index) && !rules.some((rule) => rule.unread && member.networks.includes(rule.network));

function vmAccess(member, { index, rules }) {
  const r = index.get(member.address);
  const address = externalAddress(r, index);
  if (address === false) return { state: 'private' };
  const open = openPorts(member, rules);
  if (!open.length) return { state: rulesAreComplete(member, rules, index) ? 'private' : 'unknown' };
  if (address === null) return { state: 'unknown' };
  const evidence = [...new Set(open.map((o) => o.rule.address))].map((a) => ({ address: a }));
  return { state: 'public', access: { target: r.address, via: 'network', ports: [...new Map(open.map((o) => [JSON.stringify(o.ports), o.ports])).values()], basis: 'resolved', evidence } };
}

/** 承認済みネットワークの全開放。true / false / null（読めない） */
function authorizedAll(r, path, attr) {
  const networks = valueAt(r, path);
  if (networks === UNKNOWN) return null;
  const values = (networks ?? []).map((n) => n?.[attr]);
  if (values.some((v) => typeof v === 'string' && isEverywhere(v))) return true;
  return values.some((v) => v == null) ? null : false;
}

function databaseAccess(r, enabled, networks, label) {
  if (enabled === false) return { state: 'private' };
  if (enabled === null || networks === null) return { state: 'unknown' };
  if (!networks) return { state: 'private' };
  return { state: 'public', access: { target: r.address, via: 'policy', ports: [], basis: 'declared', evidence: [{ text: label, address: r.address }] } };
}

function flag(r, path, fallback) {
  const value = valueAt(r, path);
  if (value === UNKNOWN) return null;
  return value ?? fallback;
}

const sqlAccess = (r) => databaseAccess(r, flag(r, 'settings.0.ip_configuration.0.ipv4_enabled', true), authorizedAll(r, 'settings.0.ip_configuration.0.authorized_networks', 'value'), '承認済みネットワーク');
const alloyAccess = (r) => databaseAccess(r, flag(r, 'network_config.0.enable_public_ip', false), authorizedAll(r, 'network_config.0.authorized_external_networks', 'cidr_range'), '承認済みネットワーク');

/** GKE の制御プレーンは、切らない限り公開で、承認済みネットワークが無ければ全開放 */
function clusterAccess(r) {
  const privateEndpoint = flag(r, 'private_cluster_config.0.enable_private_endpoint', false);
  if (privateEndpoint === true) return { state: 'private' };
  // 書かれていなければ、plan では未確定でも承認済みネットワークは無い
  const written = r.expressions.master_authorized_networks_config;
  const config = valueAt(r, 'master_authorized_networks_config');
  if ((config === UNKNOWN && written) || privateEndpoint === null) return { state: 'unknown' };
  const open = !written || (config?.[0]?.cidr_blocks ?? []).some((b) => isEverywhere(b.cidr_block));
  if (!open) return { state: 'private' };
  return { state: 'public', access: { target: r.address, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text: '公開エンドポイント', address: r.address }] } };
}

function loadBalancerAccess(r, relations) {
  const external = listensExternally(r);
  if (external === null) return { state: 'unknown' };
  if (!external) return { state: 'private' };
  const allows = relations.filter((x) => x.type === 'firewall-allow' && x.to === r.address);
  return { state: 'public', access: { target: r.address, via: 'network', ports: allows.map((a) => a.detail.ports), basis: allows.map((a) => a.basis).reduce(weakerBasis), evidence: [{ text: '外部の転送ルール', address: r.address }] } };
}

function apiGatewayAccess(r) {
  return { state: 'public', access: { target: r.address, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text: '公開エンドポイント', address: r.address }] } };
}

const NETWORK_ACCESS = Object.freeze({
  google_sql_database_instance: sqlAccess,
  google_alloydb_instance: alloyAccess,
  google_container_cluster: clusterAccess,
  google_api_gateway_gateway: apiGatewayAccess,
  ...Object.fromEntries(FORWARDING_RULES.map((type) => [type, (r, relations) => loadBalancerAccess(r, relations)])),
});

// ネットワークの中に置いても外部アドレスを持たない種類
const NO_ADDRESS = new Set(['google_redis_instance', 'google_redis_cluster', 'google_memcache_instance', 'google_memorystore_instance', 'google_filestore_instance', 'google_vpc_access_connector', 'google_compute_router_nat']);

// 設定が読めず、公開かどうかを言えない種類。App Engine はファイアウォールが別の部品にある
const UNREAD_TYPES = new Set(['google_app_engine_application']);

// 誰でも呼べる権限と ingress で公開が決まる種類。値は ingress の属性
const ALL_INGRESS = new Set(['INGRESS_TRAFFIC_ALL', 'ALLOW_ALL', 'all']);
const INGRESS = Object.freeze({
  google_cloud_run_v2_service: 'ingress',
  google_cloud_run_service: 'metadata.0.annotations',
  google_cloudfunctions_function: 'ingress_settings',
  google_cloudfunctions2_function: 'service_config.0.ingress_settings',
});

/** Cloud Run の第 1 世代は、注釈に ingress を書く */
const ingressValue = (r) => (r.type === 'google_cloud_run_service' ? r.values.metadata?.[0]?.annotations?.['run.googleapis.com/ingress'] : valueAt(r, INGRESS[r.type]));

/** 全開放か。true / false / null（読めない）。書かれていなければ API の既定の全開放 */
function ingressOpen(r) {
  const value = ingressValue(r);
  if (value === UNKNOWN) return exprAt(r.expressions, INGRESS[r.type]) ? null : true;
  return value == null || ALL_INGRESS.has(value);
}

function serverlessAccess(r, publicBindings, unreadOwners) {
  const open = ingressOpen(r);
  if (open === false) return { state: 'private' };
  const bindings = publicBindings.filter((b) => b.owners.includes(r.address));
  const evidence = [...bindings.map((b) => ({ text: '公開の呼び出し権限', address: b.address })), ...(r.values.invoker_iam_disabled === true ? [{ text: '呼び出しの IAM なし', address: r.address }] : [])];
  if (!evidence.length) return { state: unreadOwners.has(r.address) ? 'unknown' : 'private' };
  if (open === null) return { state: 'unknown' };
  return { state: 'public', access: { target: r.address, via: 'endpoint', ports: [], basis: 'declared', evidence } };
}

const PUBLIC_ACLS = new Set(['publicRead', 'publicReadWrite']);
const PUBLIC_ENTITY = /(?:^|:)(?:allUsers|allAuthenticatedUsers)$/;

/** 公開のレガシー ACL。バケット全体の IAM に統一したバケットでは効かない */
function aclAccesses(index) {
  const refsToBucket = (r) => refsOf(r.expressions.bucket, index).filter((a) => index.get(a).type === 'google_storage_bucket');
  const acl = resourcesOfType(index, 'google_storage_bucket_acl').filter((a) => PUBLIC_ACLS.has(a.values.predefined_acl) || (a.values.role_entity ?? []).some((e) => PUBLIC_ENTITY.test(e)));
  const entries = ['google_storage_bucket_access_control', 'google_storage_default_object_access_control', 'google_storage_object_access_control'].flatMap((t) => resourcesOfType(index, t)).filter((a) => PUBLIC_ENTITY.test(a.values.entity ?? ''));
  return [...acl, ...entries].flatMap((a) => refsToBucket(a).map((target) => ({ target, via: 'acl', ports: [], basis: 'declared', evidence: [{ text: '公開 ACL', address: a.address }] }))).filter(({ target }) => index.get(target).values.uniform_bucket_level_access !== true);
}

/** バケットの公開防止。これがあれば、誰でもへの権限は届かない */
const isPrevented = (r) => r?.values.public_access_prevention === 'enforced';

// ファイアウォールの対象でも、外部アドレスを読まない種類。GKE は制御プレーンを見て、Dataproc は読まない
const NOT_VM_ACCESS = new Set(['google_container_cluster', 'google_container_node_pool', 'google_dataproc_cluster']);

/**
 * @param {{ index: Map<string, object>, ctx: object, nodes: object[], relations: object[] }} input
 * @returns {{ states: Map<string, 'public'|'private'|'unknown'>, accesses: object[] }}
 */
export function exposureOf({ index, ctx, nodes, relations }) {
  const publicBindings = ctx.bindings.filter((b) => b.members.isPublic);
  const unreadOwners = new Set(ctx.bindings.filter((b) => b.members.unread).flatMap((b) => b.owners));
  const vms = ctx.members.flatMap((member) => (NOT_VM_ACCESS.has(index.get(member.address).type) ? [] : [[member.address, vmAccess(member, { index, rules: ctx.rules })]]));
  const others = nodes.flatMap((r) => {
    if (r.type in INGRESS) return [[r.address, serverlessAccess(r, publicBindings, unreadOwners)]];
    if (r.type in NETWORK_ACCESS) return [[r.address, NETWORK_ACCESS[r.type](r, relations)]];
    if (NO_ADDRESS.has(r.type)) return [[r.address, { state: 'private' }]];
    return UNREAD_TYPES.has(r.type) ? [[r.address, { state: 'unknown' }]] : [];
  });
  const decided = new Set(others.map(([id]) => id));
  const byPolicy = publicBindings.flatMap((b) => b.owners.filter((o) => !(index.get(o).type in INGRESS) && !isPrevented(index.get(o))).map((target) => ({ target, via: 'policy', ports: [], basis: 'declared', evidence: [{ text: '公開の IAM', address: b.address }] })));
  const dataset = datasetPublicAccess(index).map((a) => ({ target: a.address, via: 'policy', ports: [], basis: 'declared', evidence: [{ text: '公開の IAM', address: a.address }] }));
  const direct = [...byPolicy, ...dataset, ...aclAccesses(index).filter((a) => !isPrevented(index.get(a.target)))];
  const unread = [...unreadOwners].filter((id) => !decided.has(id));
  return {
    states: new Map([...vms, ...others].map(([id, { state }]) => [id, state]).concat(unread.map((id) => [id, 'unknown']), direct.map((a) => [a.target, 'public']))),
    accesses: [...[...vms, ...others].flatMap(([, { access }]) => (access ? [access] : [])), ...new Map(direct.map((a) => [`${a.target}|${a.via}`, a])).values()],
  };
}
