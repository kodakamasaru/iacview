import { instanceKey } from '../../../../model/extract/plan/address.mjs';
import { CONNECTIONS, LOAD_BALANCER_PARTS, PART_TYPES, READ_TYPES, SERVICE_NODES, serviceOf } from './services.mjs';

export const isSupportedType = (type) => type.startsWith('google_');

const IAM_TYPE = /_iam_(?:member|binding|policy|custom_role)$/;

export const readsType = (type) =>
  type in SERVICE_NODES || PART_TYPES.has(type) || LOAD_BALANCER_PARTS.has(type) || READ_TYPES.has(type) || IAM_TYPE.test(type) || CONNECTIONS.some((c) => c.type === type);

export const rowOf = (resource) => SERVICE_NODES[resource.type];

const ROLE_OF_PART = Object.freeze({ google_compute_subnetwork: 'subnet' });

export const roleOf = (resource) => ROLE_OF_PART[resource.type] ?? rowOf(resource)?.role;
export const isNetworkOnly = (resource) => rowOf(resource)?.networkOnly === true;
export const isOffPath = (resource) => rowOf(resource)?.offPath === true;
export const isNodeResource = (resource) => resource.mode === 'managed' && resource.type in SERVICE_NODES;
export { serviceOf };

export function variantOf(resource) {
  if (resource.type !== 'google_compute_forwarding_rule' && resource.type !== 'google_compute_global_forwarding_rule') return undefined;
  return resource.values.load_balancing_scheme?.startsWith('INTERNAL') ? 'internal' : 'external';
}

const NAME_KEYS = ['name', 'account_id', 'display_name', 'instance_id', 'cluster_id', 'repository_id', 'dataset_id', 'secret_id', 'pipeline_id', 'workstation_id', 'catalog_id', 'stream_id', 'bucket', 'site_id'];

const usable = (value) => typeof value === 'string' && value !== '';

function fallbackName(resource) {
  const generic = ['this', 'main', 'default'].includes(resource.name);
  const moduleName = resource.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  const key = instanceKey(resource.address);
  return `${generic && moduleName ? moduleName : resource.name}${key === null ? '' : `[${key}]`}`;
}

export function displayName(resource) {
  const key = NAME_KEYS.find((k) => usable(resource.values[k]));
  return key ? resource.values[key] : fallbackName(resource);
}
