import { instanceKey } from '../../../../model/extract/plan/address.mjs';
import { CONNECTIONS, PART_TYPES, SERVICE_NODES, serviceOf } from './services.mjs';

export const isSupportedType = (type) => type.startsWith('cloudflare_');

export const readsType = (type) => type in SERVICE_NODES || PART_TYPES.has(type) || CONNECTIONS.some((c) => c.type === type);

const rowOf = (resource) => SERVICE_NODES[resource.type];

export const roleOf = (resource) => rowOf(resource)?.role;
export const isOffPath = (resource) => rowOf(resource)?.offPath === true;
export const READ_IDENTITIES = Object.freeze({
  cloudflare_zone: [['name', 'name'], ['id', 'id'], ['zone_id', 'id']],
  cloudflare_workers_kv_namespace: [['title', 'title'], ['namespace_id', 'id'], ['id', 'id']],
  cloudflare_d1_database: [['name', 'name'], ['database_id', 'uuid'], ['database_id', 'id'], ['id', 'id']],
  cloudflare_r2_bucket: [['bucket_name', 'name'], ['name', 'name']],
  cloudflare_queue: [['queue_name', 'queue_name'], ['queue_id', 'queue_id']],
  cloudflare_workers_script: [['script_name', 'script_name'], ['script_name', 'name', 'cloudflare_worker']],
});
const isOwnRead = (resource) => resource.mode === 'data' && resource.type in READ_IDENTITIES && !resource.sameAs;
export const isNodeResource = (resource) => (resource.mode === 'managed' || isOwnRead(resource)) && resource.type in SERVICE_NODES;
export { serviceOf };

const NAME_KEYS = ['name', 'script_name', 'queue_name', 'title', 'hostname', 'domain', 'email', 'pattern', 'prefix', 'description'];

const usable = (value) => typeof value === 'string' && value !== '';

function fallbackName(resource) {
  const generic = ['this', 'main', 'default'].includes(resource.name);
  const moduleName = resource.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  const key = instanceKey(resource.address);
  return `${generic && moduleName ? moduleName : resource.name}${key === null ? '' : `[${key}]`}`;
}

const schedulesOf = (resource) => (Array.isArray(resource.values.schedules) ? resource.values.schedules.map((s) => s?.cron).filter(usable) : []);

export function displayName(resource) {
  const crons = schedulesOf(resource);
  if (crons.length) return crons.join(', ');
  const key = NAME_KEYS.find((k) => usable(resource.values[k]));
  return key ? resource.values[key] : fallbackName(resource);
}
