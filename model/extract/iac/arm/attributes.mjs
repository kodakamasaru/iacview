// 入口（ARM）: 属性の変換。ARM の properties を Terraform の azurerm の属性名にする。
// 既定は camelCase → snake_case と、{ id } → <名前>_id、[{ id }] → <単数>_ids。合わないものだけ表に書く。
//   KEY_NAMES : どの種類でも同じ読み替え
//   PATHS     : 種類ごとの読み替え。パス（ARM）→ 属性（a.b はブロック a の中の b）か、値から属性を作る関数
//   FINISHES  : 属性をまとめて作り直すもの
//   PUBLIC_ACCESS_TYPES : provider の schema に公開の属性がある種類。ARM では書かないことがあるので既定を足す
import { isOpen } from './expressions.mjs';

const KEY_NAMES = Object.freeze({
  privateIPAllocationMethod: 'private_ip_address_allocation',
  publicIPAllocationMethod: 'allocation_method',
  publicIPAddressConfiguration: 'public_ip_address',
  vnetSubnetID: 'vnet_subnet_id',
  serverFarmId: 'service_plan_id',
  privateLinkServiceId: 'private_connection_resource_id',
  groupIds: 'subresource_names',
  privateLinkServiceConnections: 'private_service_connection',
  manualPrivateLinkServiceConnections: 'private_service_connection',
  ipSecurityRestrictions: 'ip_restriction',
  ipSecurityRestrictionsDefaultAction: 'ip_restriction_default_action',
  publicNetworkAccess: 'public_network_access',
  startIP: 'start_ip',
  endIP: 'end_ip',
  count: 'node_count',
  permissions: 'permissions',
  securityRules: 'security_rule',
  ipConfigurations: 'ip_configuration',
  frontendIPConfigurations: 'frontend_ip_configuration',
});

const FREE_FORM = new Set(['tags', 'app_settings']);
const snake = (key) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();

/** enableXxx は azurerm では xxx_enabled */
function attributeName(key) {
  if (KEY_NAMES[key]) return KEY_NAMES[key];
  const enabled = key.match(/^enable([A-Z].*)$/);
  return enabled ? `${snake(enabled[1])}_enabled` : snake(key);
}

const singular = (name) => name.replace(/s$/, '');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !isOpen(value);
const isIdOnly = (value) => isObject(value) && Object.keys(value).length === 1 && 'id' in value;

function assign(attrs, name, value) {
  attrs[name] = Array.isArray(attrs[name]) && Array.isArray(value) ? [...attrs[name], ...value] : value;
}

/** ARM のオブジェクトを属性にする。properties は 1 段上に広げる。入れ子のオブジェクトは Terraform のブロック（1 要素の配列）にする */
export function toAttrs(object) {
  const attrs = {};
  Object.entries(object).forEach(([key, value]) => {
    if (key === 'properties' && isObject(value)) return Object.assign(attrs, toAttrs(value));
    const name = attributeName(key);
    if (value === undefined) return undefined;
    if (isIdOnly(value)) return assign(attrs, `${name}_id`, value.id);
    if (Array.isArray(value) && value.length && value.every(isIdOnly)) return assign(attrs, `${singular(name)}_ids`, value.map((v) => v.id));
    if (Array.isArray(value) && value.length && value.every(isObject)) return assign(attrs, KEY_NAMES[key] ?? singular(name), value.map(toAttrs));
    if (FREE_FORM.has(name) && isObject(value)) return assign(attrs, name, value);
    if (isObject(value)) {
      const block = toAttrs(value);
      return Object.keys(block).length ? assign(attrs, name, [block]) : undefined;
    }
    return assign(attrs, name, value);
  });
  return attrs;
}

/** a.b の形の属性を、ブロックの中に置く */
function setAttr(attrs, path, value) {
  const [first, ...rest] = path.split('.');
  if (!rest.length) return assign(attrs, first, value);
  attrs[first] ??= [{}];
  return setAttr(attrs[first][0], rest.join('.'), value);
}

function takePath(object, keys) {
  const [key, ...rest] = keys;
  if (!isObject(object) || !(key in object)) return { found: false };
  if (rest.length) {
    const taken = takePath(object[key], rest);
    return taken.found ? { found: true, value: taken.value, object: { ...object, [key]: taken.object } } : taken;
  }
  const { [key]: value, ...others } = object;
  return { found: true, value, object: others };
}

const ids = (list) => (isOpen(list) ? list : list.map((item) => (isObject(item) ? item.id : item)));
const nameMap = (list) => (isOpen(list) ? list : Object.fromEntries(list.map(({ name, value }) => [name, value])));
const portsOf = (list) => (isOpen(list) ? list : list.map(({ port, protocol }) => ({ port, protocol })));
const rangesOf = (list) => (isOpen(list) ? list : list.map((rule) => rule.ipAddressOrRange));

const delegationsOf = (list) => (isOpen(list) ? list : list.map(({ name, properties }) => ({ name, service_delegation: [{ name: properties?.serviceName }] })));

const VM_PATHS = Object.freeze({
  'properties.hardwareProfile.vmSize': 'size',
  'properties.osProfile.adminUsername': 'admin_username',
  'properties.osProfile.adminPassword': 'admin_password',
  'properties.osProfile.computerName': 'computer_name',
  'properties.osProfile.linuxConfiguration.disablePasswordAuthentication': 'disable_password_authentication',
  'properties.storageProfile.imageReference': (v) => ({ source_image_reference: [toAttrs(v)] }),
  'properties.storageProfile.osDisk.caching': 'os_disk.caching',
  'properties.storageProfile.osDisk.managedDisk.storageAccountType': 'os_disk.storage_account_type',
  'properties.networkProfile.networkInterfaces': (v) => ({ network_interface_ids: ids(v) }),
  // 残りは azurerm の属性に対応が無い
  'properties.osProfile': () => ({}),
  'properties.storageProfile': () => ({}),
});

const SCALE_SET_PATHS = Object.freeze({
  'sku.name': 'sku',
  'sku.capacity': 'instances',
  'properties.virtualMachineProfile.networkProfile.networkInterfaceConfigurations': (v) => (isOpen(v) ? { network_interface: v } : { network_interface: v.map(toAttrs) }),
});

const FLEXIBLE_SERVER_PATHS = Object.freeze({
  'properties.network.delegatedSubnetResourceId': 'delegated_subnet_id',
  'properties.network.publicNetworkAccess': 'public_network_access',
  'properties.administratorLoginPassword': 'administrator_password',
});

const WEB_PATHS = Object.freeze({
  'properties.siteConfig.appSettings': (v) => ({ app_settings: nameMap(v) }),
});

const table = (types, row) => Object.fromEntries(types.map((type) => [type, row]));

const PATHS = Object.freeze({
  ...table(['azurerm_linux_virtual_machine', 'azurerm_windows_virtual_machine', 'azurerm_virtual_machine'], VM_PATHS),
  ...table(['azurerm_linux_virtual_machine_scale_set', 'azurerm_windows_virtual_machine_scale_set', 'azurerm_virtual_machine_scale_set', 'azurerm_orchestrated_virtual_machine_scale_set'], SCALE_SET_PATHS),
  ...table(['azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_linux_function_app', 'azurerm_windows_function_app', 'azurerm_logic_app_standard', 'azurerm_function_app_flex_consumption'], WEB_PATHS),
  azurerm_virtual_network: { 'properties.addressSpace.addressPrefixes': 'address_space' },
  azurerm_subnet: { 'properties.addressPrefix': (v) => ({ address_prefixes: [v] }), 'properties.addressPrefixes': 'address_prefixes', 'properties.delegations': (v) => ({ delegation: delegationsOf(v) }) },
  azurerm_public_ip: { 'sku.name': 'sku' },
  azurerm_lb: { 'sku.name': 'sku' },
  azurerm_bastion_host: { 'sku.name': 'sku' },
  azurerm_container_registry: { 'sku.name': 'sku' },
  azurerm_kubernetes_cluster: {
    'properties.apiServerAccessProfile.enablePrivateCluster': 'private_cluster_enabled',
    'properties.apiServerAccessProfile.authorizedIPRanges': 'api_server_access_profile.authorized_ip_ranges',
    'properties.identityProfile.kubeletidentity.resourceId': 'kubelet_identity.user_assigned_identity_id',
    'properties.agentPoolProfiles': (v) => (isOpen(v) ? { default_node_pool: v } : { default_node_pool: v.slice(0, 1).map(toAttrs) }),
  },
  azurerm_postgresql_flexible_server: FLEXIBLE_SERVER_PATHS,
  azurerm_mysql_flexible_server: FLEXIBLE_SERVER_PATHS,
  azurerm_cosmosdb_account: { 'properties.ipRules': (v) => ({ ip_range_filter: rangesOf(v) }) },
  azurerm_key_vault: { 'properties.sku.name': 'sku_name', 'properties.sku': () => ({}) },
  azurerm_redis_cache: { 'properties.sku.name': 'sku_name', 'properties.sku.family': 'family', 'properties.sku.capacity': 'capacity' },
  azurerm_container_app: { 'properties.configuration.ingress.external': 'ingress.external_enabled', 'properties.environmentId': 'container_app_environment_id', 'properties.managedEnvironmentId': 'container_app_environment_id' },
  azurerm_container_app_environment: { 'properties.vnetConfiguration.internal': 'internal_load_balancer_enabled', 'properties.vnetConfiguration.infrastructureSubnetId': 'infrastructure_subnet_id' },
  azurerm_container_group: { 'properties.ipAddress.type': 'ip_address_type', 'properties.ipAddress.ports': (v) => ({ exposed_port: portsOf(v) }) },
  azurerm_app_service_virtual_network_swift_connection: { 'properties.subnetResourceId': 'subnet_id' },
  azurerm_monitor_diagnostic_setting: { 'properties.workspaceId': 'log_analytics_workspace_id' },
  azurerm_eventgrid_system_topic: { 'properties.source': 'source_resource_id' },
  azurerm_cdn_frontdoor_origin: { 'properties.hostName': 'host_name' },
  azurerm_role_definition: { 'properties.roleName': 'name' },
});

const STORAGE_SKU = /^(Standard|Premium)_(\w+)$/;

function storageSku(attrs) {
  const name = attrs.sku_name;
  if (typeof name !== 'string') return attrs;
  const [, tier, replication] = name.match(STORAGE_SKU) ?? [];
  const { sku_name: _, ...rest } = attrs;
  return { ...rest, account_tier: tier, account_replication_type: replication };
}

function renamed(attrs, from, to) {
  const { [from]: value, ...rest } = attrs;
  return value === undefined ? attrs : { ...rest, [to]: value };
}

const EVERYWHERE = new Set(['Any', 'any']);

/** ARM の受信の制限は ipAddress に Any やサービスタグを書く */
function restrictionOf(rule) {
  const { tag, ip_address: address, ...rest } = rule;
  if (tag === 'ServiceTag') return { ...rest, service_tag: address };
  return { ...rest, ip_address: EVERYWHERE.has(address) ? '0.0.0.0/0' : address };
}

function siteConfig(attrs) {
  const [config] = attrs.site_config ?? [];
  if (!config || !Array.isArray(config.ip_restriction)) return attrs;
  return { ...attrs, site_config: [{ ...config, ip_restriction: config.ip_restriction.map(restrictionOf) }] };
}

/** 書かれていなければ公開 IP を持たない。Terraform の既定（Public）とは逆 */
const containerGroup = (attrs) => ({ ip_address_type: 'None', ...attrs });

const servicePlan = (attrs) => {
  const linux = attrs.reserved === true || String(attrs.kind ?? '').toLowerCase().includes('linux');
  return { ...attrs, os_type: linux ? 'Linux' : 'Windows' };
};

const DESTINATIONS = Object.freeze({ AzureFunction: 'azure_function_endpoint.function_id', EventHub: 'eventhub_id', ServiceBusQueue: 'service_bus_queue_id', ServiceBusTopic: 'service_bus_topic_id' });

/** 配信先の種類ごとに属性が分かれる */
function eventSubscription(attrs) {
  const [destination] = Array.isArray(attrs.destination) ? attrs.destination : [];
  const attr = DESTINATIONS[destination?.endpoint_type];
  if (!attr || destination.resource_id === undefined) return attrs;
  const { destination: _, ...rest } = attrs;
  setAttr(rest, attr, destination.resource_id);
  return rest;
}

/** ARM は Blob / Container / None、Terraform は blob / container / private */
function containerAccess(attrs) {
  const { public_access: access, ...rest } = attrs;
  if (access === undefined || isOpen(access)) return access === undefined ? rest : { ...rest, container_access_type: access };
  const text = String(access).toLowerCase();
  return { ...rest, container_access_type: text === 'none' ? 'private' : text };
}

const titleCase = (value) => (typeof value === 'string' ? `${value[0].toUpperCase()}${value.slice(1).toLowerCase()}` : value);

/** ARM は大文字小文字を区別しない。Terraform の値にそろえる */
const securityRule = (attrs) => ({ ...attrs, access: titleCase(attrs.access), direction: titleCase(attrs.direction) });

const FINISHES = Object.freeze({
  azurerm_network_security_rule: securityRule,
  azurerm_storage_account: (attrs) => renamed(renamed(renamed(storageSku(attrs), 'allow_blob_public_access', 'allow_nested_items_to_be_public'), 'network_acls', 'network_rules'), 'kind', 'account_kind'),
  azurerm_storage_container: containerAccess,
  azurerm_service_plan: servicePlan,
  azurerm_container_group: containerGroup,
  azurerm_eventgrid_event_subscription: eventSubscription,
  azurerm_linux_web_app: siteConfig,
  azurerm_windows_web_app: siteConfig,
  azurerm_linux_function_app: siteConfig,
  azurerm_windows_function_app: siteConfig,
  azurerm_logic_app_standard: siteConfig,
});

// 確かめた版は azurerm 5.12 の schema
const PUBLIC_ACCESS_TYPES = new Set([
  'azurerm_api_management', 'azurerm_static_web_app', 'azurerm_container_app_environment', 'azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_linux_function_app',
  'azurerm_windows_function_app', 'azurerm_function_app_flex_consumption', 'azurerm_logic_app_standard', 'azurerm_batch_account', 'azurerm_virtual_desktop_host_pool',
  'azurerm_virtual_desktop_workspace', 'azurerm_automation_account', 'azurerm_mssql_server', 'azurerm_postgresql_flexible_server', 'azurerm_mysql_flexible_server', 'azurerm_redis_cache',
  'azurerm_managed_redis', 'azurerm_mongo_cluster', 'azurerm_storage_account', 'azurerm_managed_disk', 'azurerm_cosmosdb_account', 'azurerm_kusto_cluster', 'azurerm_synapse_workspace',
  'azurerm_databricks_workspace', 'azurerm_servicebus_namespace', 'azurerm_eventhub_namespace', 'azurerm_eventgrid_domain', 'azurerm_eventgrid_namespace', 'azurerm_eventgrid_topic',
  'azurerm_signalr_service', 'azurerm_web_pubsub', 'azurerm_iothub', 'azurerm_iothub_dps', 'azurerm_iothub_device_update_account', 'azurerm_iotcentral_application', 'azurerm_key_vault',
  'azurerm_key_vault_managed_hardware_security_module', 'azurerm_recovery_services_vault', 'azurerm_ai_foundry', 'azurerm_cognitive_account', 'azurerm_machine_learning_workspace',
  'azurerm_search_service', 'azurerm_bot_service_azure_bot', 'azurerm_healthcare_service', 'azurerm_video_indexer_account', 'azurerm_monitor_workspace', 'azurerm_dashboard_grafana',
  'azurerm_app_configuration', 'azurerm_container_registry',
]);

/** ARM の値は Enabled / Disabled だけ。plan では両方の書き方があるので、両方にそろえる */
function publicAccess(type, attrs) {
  if (!PUBLIC_ACCESS_TYPES.has(type)) return attrs;
  const written = attrs.public_network_access;
  if (written === undefined) return { ...attrs, public_network_access_enabled: true };
  return { ...attrs, public_network_access_enabled: isOpen(written) ? written : String(written).toLowerCase() === 'enabled' };
}

/** 本体の sku を属性にする。読み替えが無ければ sku_name と sku_tier */
function skuAttrs(sku) {
  if (!isObject(sku)) return sku === undefined ? {} : { sku_name: sku };
  return { ...(sku.name === undefined ? {} : { sku_name: sku.name }), ...(sku.tier === undefined ? {} : { sku_tier: sku.tier }) };
}

/**
 * @param {string} type Terraform の種類
 * @param {{ sku?: object, kind?: string, properties: object }} body ARM の本体
 * @returns {object} 属性。値は定数か Open
 */
export function attributesOf(type, body) {
  const hoisted = {};
  const rest = Object.entries(PATHS[type] ?? {}).reduce((object, [path, target]) => {
    const taken = takePath(object, path.split('.'));
    if (!taken.found) return object;
    if (typeof target === 'function') Object.entries(target(taken.value)).forEach(([name, value]) => assign(hoisted, name, value));
    else setAttr(hoisted, target, taken.value);
    return taken.object;
  }, body);
  const attrs = { ...toAttrs({ properties: rest.properties, ...(rest.kind === undefined ? {} : { kind: rest.kind }) }), ...skuAttrs(rest.sku), ...hoisted };
  return publicAccess(type, (FINISHES[type] ?? ((x) => x))(attrs));
}
