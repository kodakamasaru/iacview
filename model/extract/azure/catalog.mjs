import { CONNECTIONS, PART_TYPES, SERVICE_NODES } from './services.mjs';

const PART_ROLES = Object.freeze({ azurerm_subnet: 'subnet' });

export const roleOf = (resource) => PART_ROLES[resource.type] ?? SERVICE_NODES[resource.type]?.role;

export const isSupportedType = (type) => type.startsWith('azurerm_') || type.startsWith('azuread_');

export const readsType = (type) => type in SERVICE_NODES || PART_TYPES.has(type) || CONNECTIONS.some((c) => c.type === type);

export const isNetworkOnly = (resource) => SERVICE_NODES[resource.type]?.networkOnly === true;
export const isOffPath = (resource) => SERVICE_NODES[resource.type]?.offPath === true;
export const isNodeResource = (resource) => resource.mode === 'managed' && resource.type in SERVICE_NODES;

const NAME_KEYS = ['name', 'display_name', 'user_principal_name'];

export function displayName(resource) {
  const key = NAME_KEYS.find((k) => typeof resource.values[k] === 'string');
  return key ? resource.values[key] : (resource.values.tags?.Name ?? resource.name);
}
