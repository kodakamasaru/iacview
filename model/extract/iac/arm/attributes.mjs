// 入口（ARM）: 属性の変換。ARM の properties を Terraform の azurerm の属性名にする。
// 既定は camelCase → snake_case と、{ id } → <名前>_id、[{ id }] → <単数>_ids。合わないものだけ表に書く。
//   KEY_NAMES : どの種類でも同じ読み替え
//   PATHS     : 種類ごとの読み替え。パス（ARM）→ 属性（a.b はブロック a の中の b）か、値から属性を作る関数
//   FINISHES  : 属性をまとめて作り直すもの
//   PUBLIC_ACCESS_TYPES : provider の schema に公開の属性がある種類。ARM では書かないことがあるので既定を足す
// オブジェクトの位置の Open は中身が読めない。読み取りは takePath と listOf を通し、その先の属性をすべて同じ Open にする。既定は Open に当てない。
import { Default, isOpen, Open, pointsAt, Ref, refsOf } from './expressions.mjs';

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
// { id } を書くキー。Open でも <名前>_id にする
const ID_KEYS = new Set(['publicIPAddress', 'publicIPPrefix', 'subnet']);
const PUBLIC_IP_KEYS = new Set(['publicIPAddress', 'publicIPPrefix']);
// 外部アドレスを持つブロックの列
const IP_BLOCK_KEYS = new Set(['ipConfigurations', 'frontendIPConfigurations']);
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

const isIdItem = (value) => isIdOnly(value) || isOpen(value);
const isBlockItem = (value) => isObject(value) || isOpen(value);

function assign(attrs, name, value) {
  attrs[name] = Array.isArray(attrs[name]) && Array.isArray(value) ? [...attrs[name], ...value] : value;
}

/** 木の中の値を読む。途中が Open なら中身は読めないので、その先はすべて同じ Open になる */
export const at = (tree, ...path) => path.reduce((node, key) => (isOpen(node) ? node : node?.[key]), tree);

/** 指す先が決まらない Open は、候補の参照を持たせない。持たせると「指している」と確定する */
export const undecided = (value) => (isOpen(value) && !pointsAt(value) ? new Open(value.text) : value);

const publicIpOf = (value) => undecided(isOpen(value) ? value : value.id);

/** 外部アドレスを持つブロック。項目か properties が Open なら、外部アドレスも読めない */
function ipBlock(item) {
  const body = at(item, 'properties');
  if (!isOpen(body)) return toAttrs(item);
  return { ...(isOpen(item) ? {} : { name: item.name }), public_ip_address_id: publicIpOf(body) };
}

/** 列の中の Open。読めない項目は 1 つでも列の結果を変える */
const openOf = (list) => (isOpen(list) ? list : [list].flat().find(isOpen));

/** 項目ごとに読む列。項目が読めなければ、列ごと読めない */
function listOf(list, read) {
  const unread = openOf(list);
  if (unread) return unread;
  const items = [list].flat().map(read);
  return openOf(items) ?? items;
}

/** 木の中の、参照でない Open */
function unreadIn(tree) {
  if (isOpen(tree)) return tree instanceof Ref ? undefined : tree;
  if (tree === null || typeof tree !== 'object') return undefined;
  return Object.values(tree).map(unreadIn).find(Boolean);
}

/** ARM のオブジェクトを属性にする。properties は 1 段上に広げる。入れ子のオブジェクトは Terraform のブロック（1 要素の配列）にする */
export function toAttrs(object) {
  if (!isObject(object)) return object;
  const attrs = {};
  Object.entries(object).forEach(([key, value]) => {
    if (key === 'properties' && isObject(value)) return Object.assign(attrs, toAttrs(value));
    const name = attributeName(key);
    if (value === undefined) return undefined;
    if (PUBLIC_IP_KEYS.has(key) && (isOpen(value) || isIdOnly(value))) return assign(attrs, `${name}_id`, publicIpOf(value));
    if (isIdOnly(value) || (isOpen(value) && ID_KEYS.has(key))) return assign(attrs, `${name}_id`, isOpen(value) ? value : value.id);
    if (Array.isArray(value) && IP_BLOCK_KEYS.has(key)) return assign(attrs, KEY_NAMES[key], value.map(ipBlock));
    if (Array.isArray(value) && value.some(isIdOnly) && value.every(isIdItem)) return assign(attrs, `${singular(name)}_ids`, value.map((v) => (isOpen(v) ? v : v.id)));
    if (Array.isArray(value) && value.some(isObject) && value.every(isBlockItem)) return assign(attrs, KEY_NAMES[key] ?? singular(name), value.map((v) => toAttrs(v)));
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

/** パスの値を取り出す。途中が Open なら、その Open が値で、木はそのまま残す */
function takePath(object, keys) {
  const [key, ...rest] = keys;
  if (isOpen(object)) return { found: true, value: object, object };
  if (!isObject(object) || !(key in object)) return { found: false };
  if (rest.length) {
    const taken = takePath(object[key], rest);
    return taken.found ? { found: true, value: taken.value, object: { ...object, [key]: taken.object } } : taken;
  }
  const { [key]: value, ...others } = object;
  return { found: true, value, object: others };
}

const ids = (list) => (isOpen(list) ? list : list.map((item) => (isObject(item) ? item.id : item)));
const nameMap = (list) => {
  const pairs = listOf(list, ({ name, value }) => [isOpen(name) ? name.text : name, value]);
  return isOpen(pairs) ? pairs : Object.fromEntries(pairs);
};
const portsOf = (list) => listOf(list, ({ port, protocol }) => ({ port, protocol }));
const rangesOf = (list) => listOf(list, (rule) => rule.ipAddressOrRange);
const connectionStringsOf = (list) => listOf(list, ({ name, type, connectionString }) => ({ name, type, value: connectionString }));

const delegationsOf = (list) => listOf(list, ({ name, properties }) => ({ name, service_delegation: [{ name: at(properties, 'serviceName') }] }));

/** ロールの操作の一覧。読めない操作があれば、ロールの全体が読めない */
const permissionsOf = (list) => listOf(list, (item) => openOf(item.actions) ?? openOf(item.dataActions) ?? toAttrs(item));

const publicConfigsOf = (nic) => [at(nic, 'properties', 'ipConfigurations')].flat().map((config) => at(config, 'properties', 'publicIPAddressConfiguration'));

/** スケールセットの NIC。外部アドレスの構成が読めなければ、NIC の列ごと読めない */
function scaleSetNics(list) {
  const unread = isOpen(list) ? list : list.flatMap(publicConfigsOf).find(isOpen);
  return { network_interface: unread ? new Open(unread.text, [...new Set(refsOf(list))]) : list.map((nic) => toAttrs(nic)) };
}

const VM_PATHS = Object.freeze({
  'properties.hardwareProfile.vmSize': 'size',
  'properties.osProfile.adminUsername': 'admin_username',
  'properties.osProfile.adminPassword': 'admin_password',
  'properties.osProfile.computerName': 'computer_name',
  'properties.osProfile.linuxConfiguration.disablePasswordAuthentication': 'disable_password_authentication',
  'properties.storageProfile.imageReference': (v) => ({ source_image_reference: isOpen(v) ? v : [toAttrs(v)] }),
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
  'properties.virtualMachineProfile.networkProfile.networkInterfaceConfigurations': scaleSetNics,
});

const FLEXIBLE_SERVER_PATHS = Object.freeze({
  'properties.network.delegatedSubnetResourceId': 'delegated_subnet_id',
  'properties.network.publicNetworkAccess': 'public_network_access',
  'properties.administratorLoginPassword': 'administrator_password',
});

const WEB_PATHS = Object.freeze({
  'properties.siteConfig.appSettings': (v) => ({ app_settings: nameMap(v) }),
  'properties.siteConfig.connectionStrings': (v) => ({ connection_string: connectionStringsOf(v) }),
});

const FIREWALL_RULE_PATHS = Object.freeze({ 'properties.startIpAddress': 'start_ip_address', 'properties.endIpAddress': 'end_ip_address', 'properties.startIP': 'start_ip', 'properties.endIP': 'end_ip' });
const FRONTEND_PATHS = Object.freeze({ 'properties.frontendIPConfigurations': (v) => ({ frontend_ip_configuration: isOpen(v) ? v : toAttrs({ frontendIPConfigurations: v }).frontend_ip_configuration }) });
const IP_CONFIG_PATHS = Object.freeze({ 'properties.ipConfigurations': (v) => ({ ip_configuration: isOpen(v) ? v : toAttrs({ ipConfigurations: v }).ip_configuration }) });

const table = (types, row) => Object.fromEntries(types.map((type) => [type, row]));

const PATHS = Object.freeze({
  ...table(['azurerm_linux_virtual_machine', 'azurerm_windows_virtual_machine', 'azurerm_virtual_machine'], VM_PATHS),
  ...table(['azurerm_linux_virtual_machine_scale_set', 'azurerm_windows_virtual_machine_scale_set', 'azurerm_virtual_machine_scale_set', 'azurerm_orchestrated_virtual_machine_scale_set'], SCALE_SET_PATHS),
  ...table(['azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_linux_function_app', 'azurerm_windows_function_app', 'azurerm_logic_app_standard', 'azurerm_function_app_flex_consumption'], WEB_PATHS),
  azurerm_virtual_network: { 'properties.addressSpace.addressPrefixes': 'address_space' },
  azurerm_subnet: { 'properties.addressPrefix': (v) => ({ address_prefixes: [v] }), 'properties.addressPrefixes': 'address_prefixes', 'properties.delegations': (v) => ({ delegation: delegationsOf(v) }) },
  ...table(['azurerm_mssql_firewall_rule', 'azurerm_postgresql_flexible_server_firewall_rule', 'azurerm_postgresql_firewall_rule', 'azurerm_cosmosdb_postgresql_firewall_rule', 'azurerm_mysql_flexible_server_firewall_rule', 'azurerm_mysql_firewall_rule', 'azurerm_mariadb_firewall_rule', 'azurerm_redis_firewall_rule', 'azurerm_mongo_cluster_firewall_rule', 'azurerm_synapse_firewall_rule'], FIREWALL_RULE_PATHS),
  ...table(['azurerm_network_interface', 'azurerm_firewall', 'azurerm_virtual_network_gateway'], IP_CONFIG_PATHS),
  azurerm_application_gateway: FRONTEND_PATHS,
  azurerm_network_security_group: { 'properties.securityRules': (v) => ({ security_rule: isOpen(v) ? v : toAttrs({ securityRules: v }).security_rule }) },
  azurerm_network_security_rule: { 'properties.access': 'access' },
  azurerm_public_ip: { 'sku.name': 'sku' },
  azurerm_lb: { 'sku.name': 'sku', ...FRONTEND_PATHS },
  azurerm_bastion_host: { 'sku.name': 'sku', ...IP_CONFIG_PATHS },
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
  azurerm_role_definition: { 'properties.roleName': 'name', 'properties.permissions': (v) => ({ permissions: permissionsOf(v) }) },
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

const isDisabled = (access) => !isOpen(access) && String(access).toLowerCase() === 'disabled';

/** 公開を絞る設定が読めなければ、公開も読めない。閉じていると書かれていれば閉じたまま */
const unreadAccess = (attrs, open) => (isDisabled(attrs.public_network_access) ? attrs : { ...attrs, public_network_access: open });

function siteConfig(attrs) {
  const block = attrs.site_config;
  if (isOpen(block)) return unreadAccess(attrs, block);
  const config = block?.[0];
  if (!config) return attrs;
  const list = config.ip_restriction;
  const written = Array.isArray(list) ? { ...attrs, site_config: [{ ...config, ip_restriction: list.map((rule) => (isOpen(rule) ? rule : restrictionOf(rule))) }] } : attrs;
  const action = config.ip_restriction_default_action;
  const unread = isOpen(action) ? action : action === 'Deny' ? unreadIn(list) : undefined;
  return unread ? unreadAccess(written, unread) : written;
}

/** VNet の中に置く属性。指す先が決まれば公開の経路は無く、決まらなければ公開も読めない */
const placedIn = (attr) => (attrs) => {
  const { [attr]: value, ...rest } = attrs;
  return isOpen(value) && !pointsAt(value) ? unreadAccess(rest, value) : attrs;
};

const apiManagement = (attrs) => (isOpen(attrs.virtual_network_type) ? unreadAccess(attrs, attrs.virtual_network_type) : attrs);

/** 許可する範囲が読めなければ、API サーバーに届くかも読めない */
function cluster(attrs) {
  const unread = unreadIn(attrs.api_server_access_profile?.[0]?.authorized_ip_ranges);
  return unread && attrs.private_cluster_enabled !== true ? { ...attrs, private_cluster_enabled: unread } : attrs;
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

const titleCase = (value) => (typeof value === 'string' && value ? `${value[0].toUpperCase()}${value.slice(1).toLowerCase()}` : value);

/** ARM は大文字小文字を区別しない。Terraform の値にそろえる */
const securityRule = (attrs) => ({ ...attrs, access: titleCase(attrs.access), direction: titleCase(attrs.direction) });

/** 本体の中に書かれた規則。ARM の入口は別の規則に分解するので、ここに来るのは azapi の本体 */
const inlineRules = (attrs) => (Array.isArray(attrs.security_rule) ? { ...attrs, security_rule: attrs.security_rule.map((rule) => (isOpen(rule) ? rule : securityRule(rule))) } : attrs);

const FINISHES = Object.freeze({
  azurerm_network_security_rule: securityRule,
  azurerm_network_security_group: inlineRules,
  azurerm_storage_account: (attrs) => renamed(renamed(renamed(storageSku(attrs), 'allow_blob_public_access', 'allow_nested_items_to_be_public'), 'network_acls', 'network_rules'), 'kind', 'account_kind'),
  azurerm_storage_container: containerAccess,
  azurerm_service_plan: servicePlan,
  azurerm_container_group: containerGroup,
  azurerm_eventgrid_event_subscription: eventSubscription,
  azurerm_api_management: apiManagement,
  azurerm_kubernetes_cluster: cluster,
  azurerm_postgresql_flexible_server: placedIn('delegated_subnet_id'),
  azurerm_mysql_flexible_server: placedIn('delegated_subnet_id'),
  azurerm_redis_cache: placedIn('subnet_id'),
  ...table(['azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_linux_function_app', 'azurerm_windows_function_app', 'azurerm_logic_app_standard', 'azurerm_function_app_flex_consumption'], siteConfig),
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

// 公開の属性の書き場所。本体が読めなければ、ここから読めないことが伝わる
const PUBLIC_ACCESS_PATHS = Object.freeze({ 'properties.publicNetworkAccess': 'public_network_access' });

/** ARM の値は Enabled / Disabled だけ。plan では両方の書き方があるので、両方にそろえる */
function publicAccess(type, attrs) {
  if (!PUBLIC_ACCESS_TYPES.has(type)) return attrs;
  const written = attrs.public_network_access;
  if (written === undefined) return { ...attrs, public_network_access_enabled: new Default(true) };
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
  const paths = { ...(PUBLIC_ACCESS_TYPES.has(type) ? PUBLIC_ACCESS_PATHS : {}), ...PATHS[type] };
  const rest = Object.entries(paths).reduce((object, [path, target]) => {
    const taken = takePath(object, path.split('.'));
    if (!taken.found) return object;
    if (typeof target === 'function') Object.entries(target(taken.value)).forEach(([name, value]) => assign(hoisted, name, value));
    else setAttr(hoisted, target, taken.value);
    return taken.object;
  }, body);
  const attrs = { ...toAttrs({ properties: rest.properties, ...(rest.kind === undefined ? {} : { kind: rest.kind }) }), ...skuAttrs(rest.sku), ...hoisted };
  return publicAccess(type, (FINISHES[type] ?? ((x) => x))(attrs));
}
