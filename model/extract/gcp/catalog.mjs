// 図にノードとして出す種類の読み方（GCP）。種類の表は services.mjs、表示名やアイコンは model/derive/gcp/display.mjs。
import { CONNECTIONS, LOAD_BALANCER_PARTS, PART_TYPES, READ_TYPES, SERVICE_NODES, serviceOf } from './services.mjs';

export const isSupportedType = (type) => type.startsWith('google_');

// 権限の種類は、対象のリソースごとにある
const IAM_TYPE = /_iam_(?:member|binding|policy|custom_role)$/;

/** 抽出器が読む種類か。読まない種類は、未対応として件数を残す */
export const readsType = (type) =>
  type in SERVICE_NODES || PART_TYPES.has(type) || LOAD_BALANCER_PARTS.has(type) || READ_TYPES.has(type) || IAM_TYPE.test(type) || CONNECTIONS.some((c) => c.type === type);

export const rowOf = (resource) => SERVICE_NODES[resource.type];

// ノードでなくても正本に残す種類の分類
const ROLE_OF_PART = Object.freeze({ google_compute_subnetwork: 'subnet' });

export const roleOf = (resource) => ROLE_OF_PART[resource.type] ?? rowOf(resource)?.role;
export const isNetworkOnly = (resource) => rowOf(resource)?.networkOnly === true;
export const isOffPath = (resource) => rowOf(resource)?.offPath === true;
export const isNodeResource = (resource) => resource.mode === 'managed' && resource.type in SERVICE_NODES;
export { serviceOf };

/** 転送ルールは、受ける相手がインターネットか内部かで見せ方が変わる。書かれていなければ外部（API の既定） */
export function variantOf(resource) {
  if (resource.type !== 'google_compute_forwarding_rule' && resource.type !== 'google_compute_global_forwarding_rule') return undefined;
  return resource.values.load_balancing_scheme?.startsWith('INTERNAL') ? 'internal' : 'external';
}

// 名前の属性。種類ごとに違うので、よく使うものから順に見る
const NAME_KEYS = ['name', 'account_id', 'display_name', 'instance_id', 'cluster_id', 'repository_id', 'dataset_id', 'secret_id', 'pipeline_id', 'workstation_id', 'catalog_id', 'stream_id', 'bucket', 'site_id'];

const usable = (value) => typeof value === 'string' && value !== '' && value !== '(sensitive)';

/** モジュールの中のリソースは名前が "this" などになりがちなので、モジュール名を補う */
function fallbackName(resource) {
  const generic = ['this', 'main', 'default'].includes(resource.name);
  const moduleName = resource.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  const key = resource.address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  return `${generic && moduleName ? moduleName : resource.name}${key ? `[${key[1] ?? key[2]}]` : ''}`;
}

export function displayName(resource) {
  const key = NAME_KEYS.find((k) => usable(resource.values[k]));
  return key ? resource.values[key] : fallbackName(resource);
}
