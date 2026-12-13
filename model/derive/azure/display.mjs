import { SERVICE_DISPLAY } from './services.mjs';

const owns = (type) => type.startsWith('azurerm_') || type.startsWith('azuread_');

const shortType = (type) => type.replace(/^azure(?:rm|ad)_/, '');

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

const AZURE_DISPLAY = Object.freeze({ ...PART_DISPLAY, ...SERVICE_DISPLAY });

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
  frameIcons: Object.freeze({ account: 'azure-subscriptions', subnet: 'azure-subnet', preset: 'azure-managed-identities', wildcard: 'azure-managed-identities', 'permission-scope': 'azure-managed-identities' }),
  shortType,
  principal: () => null,
});
