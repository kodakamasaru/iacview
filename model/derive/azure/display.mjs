// 表示器（Azure）: 種類ごとの表示名・分類・段・アイコン。形は aws/display.mjs と同じ。
import { SERVICE_DISPLAY } from './services.mjs';

const owns = (type) => type.startsWith('azurerm_') || type.startsWith('azuread_');

/** 表示名の表に無い種類の呼び方 */
const shortType = (type) => type.replace(/^azure(?:rm|ad)_/, '');

// 図に無いリソース（部品）の種類の呼び方。詳細パネルの関連リソースに出る
const PART_KINDS = Object.freeze({
  azurerm_resource_group: 'リソースグループ',
  azurerm_subnet: 'サブネット',
  azurerm_network_interface: 'NIC',
  azurerm_network_security_group: 'NSG',
  azurerm_network_security_rule: 'NSG 規則',
  azurerm_application_security_group: 'ASG',
  azurerm_public_ip: 'パブリック IP',
  azurerm_role_assignment: '役割の割り当て',
  azurerm_role_definition: 'ロール定義',
  azurerm_storage_container: 'Blob コンテナ',
});

const PART_DISPLAY = Object.freeze(Object.fromEntries(Object.entries(PART_KINDS).map(([type, kind]) => [type, { kind, category: 'network' }])));

export const AZURE_DISPLAY = Object.freeze({ ...PART_DISPLAY, ...SERVICE_DISPLAY });

// 索引の絞り込みの呼び方。outside はネットワークの外
const AZURE_INDEX_FACETS = Object.freeze({
  accountKind: 'Subscription',
  labels: { place: 'VNet・サブネット', region: 'リージョン', account: 'サブスクリプション', firewall: 'NSG', role: 'マネージド ID' },
  outside: 'VNet外',
});

export const azureDisplay = Object.freeze({
  policyUrl: () => 'https://learn.microsoft.com/azure/role-based-access-control/built-in-roles',
  name: 'azure',
  owns,
  rows: AZURE_DISPLAY,
  facets: AZURE_INDEX_FACETS,
  // リソースではないノードのアイコン
  frameIcons: Object.freeze({ account: 'azure-subscriptions', subnet: 'azure-subnet', preset: 'azure-managed-identities', wildcard: 'azure-managed-identities', 'all-scope': 'azure-managed-identities' }),
  shortType,
  principal: () => null,
});
