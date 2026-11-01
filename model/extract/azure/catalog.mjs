import { CONNECTIONS, PART_TYPES, SERVICE_NODES } from './services.mjs';

// 図にノードとして出すリソースの種類と、種類ごとの読み方（Azure）。ここに無い種類（NSG や関連付けなど）は
// ノードにはせず、エッジの「根拠」や詳細パネルの「関連リソース」として出す。
// 表示名やアイコンは持たない（model/derive/azure/display.mjs）。

const PART_ROLES = Object.freeze({ azurerm_subnet: 'subnet' });

export const roleOf = (resource) => PART_ROLES[resource.type] ?? SERVICE_NODES[resource.type]?.role;

/** このクラウドの種類か */
export const isSupportedType = (type) => type.startsWith('azurerm_') || type.startsWith('azuread_');

/** 抽出器が読む種類か。読まない種類は、未対応として件数を残す */
export const readsType = (type) => type in SERVICE_NODES || PART_TYPES.has(type) || CONNECTIONS.some((c) => c.type === type);

export const isNetworkOnly = (resource) => SERVICE_NODES[resource.type]?.networkOnly === true;
export const isOffPath = (resource) => SERVICE_NODES[resource.type]?.offPath === true;
export const isNodeResource = (resource) => resource.mode === 'managed' && resource.type in SERVICE_NODES;

const NAME_KEYS = ['name', 'display_name', 'user_principal_name'];

export function displayName(resource) {
  const key = NAME_KEYS.find((k) => typeof resource.values[k] === 'string' && resource.values[k] !== '(sensitive)');
  return key ? resource.values[key] : (resource.values.tags?.Name ?? resource.name);
}
