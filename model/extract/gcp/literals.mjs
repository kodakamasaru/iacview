// 抽出（文字列の参照、GCP）: 文字列のどれを相手とみなすか。たどる仕組みは ../literals.mjs
//   URL・パス・メールアドレス : 一意なので、どの属性でも解決する（self link、serviceAccount:、gs:// など）
//   名前                      : 偶然一致しうるので、属性ごとに相手の種類を決めて解決する（BY_NAME）
// パスとメールアドレスのプロジェクトも比べる。別のスタックの相手は、ID やメールアドレスの完全一致だけで解決する
import { withLiteralRefs } from '../literals.mjs';
import { displayName, isNodeResource, isSupportedType } from './catalog.mjs';
import { ACCOUNT_EMAIL, inProject, matchesEmail, projectOfPath } from './values.mjs';

// パスの collection/名前 → 相手の種類
const COLLECTIONS = Object.freeze({
  networks: ['google_compute_network'],
  subnetworks: ['google_compute_subnetwork'],
  routers: ['google_compute_router'],
  firewalls: ['google_compute_firewall'],
  instances: ['google_compute_instance', 'google_sql_database_instance', 'google_redis_instance', 'google_spanner_instance'],
  instanceGroupManagers: ['google_compute_instance_group_manager', 'google_compute_region_instance_group_manager'],
  instanceGroups: ['google_compute_instance_group', 'google_compute_instance_group_manager', 'google_compute_region_instance_group_manager'],
  instanceTemplates: ['google_compute_instance_template'],
  backendServices: ['google_compute_backend_service', 'google_compute_region_backend_service'],
  backendBuckets: ['google_compute_backend_bucket'],
  urlMaps: ['google_compute_url_map', 'google_compute_region_url_map'],
  disks: ['google_compute_disk', 'google_compute_region_disk'],
  topics: ['google_pubsub_topic'],
  subscriptions: ['google_pubsub_subscription'],
  secrets: ['google_secret_manager_secret'],
  cryptoKeys: ['google_kms_crypto_key'],
  datasets: ['google_bigquery_dataset'],
  services: ['google_cloud_run_v2_service', 'google_cloud_run_service'],
  functions: ['google_cloudfunctions2_function', 'google_cloudfunctions_function'],
  workflows: ['google_workflows_workflow'],
  connectors: ['google_vpc_access_connector'],
  clusters: ['google_container_cluster'],
  repositories: ['google_artifact_registry_repository'],
  buckets: ['google_logging_project_bucket_config'],
});

const PATH_END = /(?:^|\/)([A-Za-z]+)\/([\w.-]+)$/;
const STORAGE_URL = /^(?:gs:\/\/|storage\.googleapis\.com\/)([^/]+)/;
const DOCKER_REPOSITORY = /^[\w-]+-docker\.pkg\.dev\/([^/]+)\/([^/:@]+)/;

const ofType = (candidates, types) => candidates.filter((c) => types.includes(c.type));

/** パスの最後の部品の名前で相手を探す。名前は短い名前のことも、完全なパスのこともある */
const named = (candidates, name) => candidates.filter((c) => displayName(c) === name || c.values.name?.split?.('/').at(-1) === name).map((c) => c.address);

function targetsOfValue(value, candidates) {
  if (ACCOUNT_EMAIL.test(value)) return ofType(candidates, ['google_service_account']).filter((c) => matchesEmail(c, value) !== false).map((c) => c.address);
  const bucket = value.match(STORAGE_URL)?.[1];
  if (bucket) return ofType(candidates, ['google_storage_bucket']).filter((c) => c.values.name === bucket).map((c) => c.address);
  const [, project, repository] = value.match(DOCKER_REPOSITORY) ?? [];
  if (repository) return ofType(candidates, ['google_artifact_registry_repository']).filter((c) => c.values.repository_id === repository && inProject(c, project)).map((c) => c.address);
  const [, collection, name] = value.match(PATH_END) ?? [];
  if (!collection || !Object.hasOwn(COLLECTIONS, collection)) return [];
  return named(ofType(candidates, COLLECTIONS[collection]).filter((c) => inProject(c, projectOfPath(value))), name);
}

/** 値が ID、URL、メールアドレスそのものである相手 */
const exactTargets = (value, candidates) => candidates.filter((c) => [c.values.id, c.values.self_link, c.values.email, c.values.member].includes(value)).map((c) => c.address);

const isSource = (r) => isSupportedType(r.type);

// 属性 → 名前で指す相手の種類。ブロックの中に書く属性は、ブロックの名前で引く
const BY_NAME = Object.freeze([
  ['network', ['google_compute_network']],
  ['subnetwork', ['google_compute_subnetwork']],
  ['network_interface', ['google_compute_network', 'google_compute_subnetwork']],
  ['router', ['google_compute_router']],
  ['bucket', ['google_storage_bucket']],
  ['bucket_name', ['google_storage_bucket']],
  ['topic', ['google_pubsub_topic']],
  ['cluster', ['google_container_cluster']],
  ['destination', ['google_cloud_run_v2_service', 'google_cloud_run_service']],
  ['cloud_run', ['google_cloud_run_v2_service', 'google_cloud_run_service']],
  ['cloud_function', ['google_cloudfunctions_function', 'google_cloudfunctions2_function']],
]);

/** 種類の絞り込みの要らない、値だけで決まる文字列を解決する */
const withUniqueValues = (index) =>
  withLiteralRefs(index, {
    isSource,
    isCandidate: (r) => isNodeResource(r) || Object.values(COLLECTIONS).flat().includes(r.type),
    nameAttrs: {},
    targetsOfValue,
    exactTargets,
  });

/** 属性ごとに相手の種類を絞って、名前で書かれた文字列を解決する */
function withNames(index, [attr, types]) {
  const nameAttrs = Object.fromEntries([...new Set([...index.values()].map((r) => r.type))].map((type) => [type, [attr]]));
  return withLiteralRefs(index, {
    isSource,
    isCandidate: (r) => types.includes(r.type),
    nameAttrs,
    targetsOfValue: (value, candidates, byName) => (byName ? named(candidates, value) : []),
  });
}

/** @param {Map<string, object>} index indexPlan() の結果 */
export const withGcpLiteralRefs = (index) => BY_NAME.reduce(withNames, withUniqueValues(index));
