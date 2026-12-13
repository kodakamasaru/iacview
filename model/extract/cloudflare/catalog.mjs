import { instanceKey } from '../address.mjs';
import { CONNECTIONS, PART_TYPES, SERVICE_NODES, serviceOf } from './services.mjs';

export const isSupportedType = (type) => type.startsWith('cloudflare_');

export const readsType = (type) => type in SERVICE_NODES || PART_TYPES.has(type) || CONNECTIONS.some((c) => c.type === type);

const rowOf = (resource) => SERVICE_NODES[resource.type];

export const roleOf = (resource) => rowOf(resource)?.role;
export const isOffPath = (resource) => rowOf(resource)?.offPath === true;
const isReadZone = (resource) => resource.mode === 'data' && resource.type === 'cloudflare_zone' && !resource.sameAs;
export const isNodeResource = (resource) => (resource.mode === 'managed' || isReadZone(resource)) && resource.type in SERVICE_NODES;
export { serviceOf };

const NAME_KEYS = ['name', 'script_name', 'queue_name', 'title', 'hostname', 'domain', 'email', 'pattern', 'prefix', 'description'];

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
