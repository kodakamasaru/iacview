import { allRefsOf, blocksOf, isWritten, referencing, refsOfType, resourcesOfType, UNKNOWN, valueAt } from '../../../../model/extract/plan/plan.mjs';
import { writtenButUnknown } from '../../../../iac/terraform/unknown.mjs';
import { blockNsgLevels, nicNsgLevels, nicsOf, normalizeNsgRules, subnetsOf, unreadNsgs } from './network.mjs';
import { pointsAt } from '../arm/resource-id.mjs';
import { ALL_PROTOCOLS, isAllPorts, isEverywhere } from '../../../../model/schema.mjs';

const PUBLIC_IP = 'azurerm_public_ip';
const PUBLIC_IP_PREFIX = 'azurerm_public_ip_prefix';
const ALL_PORTS = Object.freeze({ protocol: ALL_PROTOCOLS, from: 0, to: 65535 });

function anyOf(values) {
  if (values.some((v) => v === true)) return true;
  return values.some((v) => v === null) ? null : false;
}

function allOf(values) {
  if (values.some((v) => v === false)) return false;
  return values.some((v) => v === null) ? null : true;
}

function flag(r, attr, fallback) {
  const value = valueAt(r, attr);
  if (value === UNKNOWN) return writtenButUnknown(r, attr) ? null : fallback;
  return value == null ? fallback : value === true;
}

const closed = (state = 'private') => ({ state });

const opened = (r, via, text, { address = r.address, ports = [], basis = 'declared' } = {}) => ({
  state: 'public',
  accesses: [{ target: r.address, via, ports, basis, evidence: [{ text, address }] }],
});

const hasPublicIpRef = (r, index) => allRefsOf(r.expressions, index).some((a) => [PUBLIC_IP, PUBLIC_IP_PREFIX].includes(index.get(a).type)) || natPublicIp(r, index);

function nicAddress(nic, index) {
  if (hasPublicIpRef(nic, index)) return true;
  if (blocksOf(nic.values.ip_configuration).some((c) => typeof c.public_ip_address_id === 'string' && c.public_ip_address_id !== '')) return true;
  const unknown = nic.unknown.ip_configuration ?? [];
  return unknown === true || unknown.some((c) => c === true || c?.public_ip_address_id === true) ? null : false;
}

const natPublicIp = (r, index) => referencing(index, r.address, 'azurerm_nat_gateway_public_ip_association').length > 0;

function blockAddress(r, i) {
  const path = `network_interface.${i}.ip_configuration`;
  const configs = r.values.network_interface[i] == null ? UNKNOWN : valueAt(r, path);
  if (configs === UNKNOWN) return null;
  return anyOf((configs ?? []).map((config, j) => {
    const ip = config == null ? UNKNOWN : valueAt(r, `${path}.${j}.public_ip_address`);
    return ip === UNKNOWN ? null : (ip ?? []).length > 0;
  }));
}

function nsgContext(index) {
  const rules = normalizeNsgRules(index);
  return { rules, unread: unreadNsgs(index), openIn: (nsgs) => rules.filter((rule) => nsgs.includes(rule.nsg) && rule.cidrs.some(isEverywhere)) };
}

const overlaps = (a, b) => a.from <= b.to && b.from <= a.to && (isAllPorts(a) || isAllPorts(b) || a.protocol === b.protocol);

function firewallOf(nicLevels, nsg) {
  const levels = Object.values(nicLevels);
  const opens = levels.filter((level) => level.state === 'read').map((level) => nsg.openIn(level.nsgs));
  if (opens.some((rules) => !rules.length)) return { open: false, ports: [], rules: [] };
  const [nearest = [ALL_PORTS], ...rest] = opens.map((rules) => rules.flatMap((rule) => rule.ports));
  const ports = nearest.filter((port) => rest.every((others) => others.some((other) => overlaps(port, other))));
  const open = ports.length > 0 && levels.some((level) => level.state === 'unread') ? null : ports.length > 0;
  return { open, ports, rules: opens.flat() };
}

const unique = (items) => [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];

function networkAccess(r, paths, nsg) {
  const judged = paths.filter((path) => path.address !== false).map(({ address, levels }) => {
    const firewall = firewallOf(levels, nsg);
    return { ...firewall, reachable: allOf([address, firewall.open]) };
  });
  const reached = judged.filter((path) => path.reachable === true);
  if (!reached.length) return closed(judged.some((path) => path.reachable === null) ? 'unknown' : 'private');
  const evidence = reached.flatMap(({ rules }) => (rules.length ? rules.map((rule) => ({ text: 'NSG の許可', address: rule.address })) : [{ text: 'NSG なし', address: r.address }]));
  return { state: 'public', accesses: [{ target: r.address, via: 'network', ports: unique(reached.flatMap((path) => path.ports)), basis: 'resolved', evidence: unique(evidence) }] };
}

const UNREAD_PATH = Object.freeze({ address: null, levels: { nic: { state: 'unread', nsgs: [] }, subnet: { state: 'unread', nsgs: [] } } });

function vmAccess(r, index, nsg) {
  const nics = nicsOf(r, index).map((a) => index.get(a));
  if (!nics.length) return closed('unknown');
  const paths = nics.map((nic) => ({ address: nicAddress(nic, index), levels: nicNsgLevels(nic, index, nsg.unread) }));
  const listed = Array.isArray(r.values.network_interface_ids) ? r.values.network_interface_ids.length : 0;
  return networkAccess(r, listed > nics.length ? [...paths, UNREAD_PATH] : paths, nsg);
}

function scaleSetAccess(r, index, nsg) {
  if (valueAt(r, 'network_interface') === UNKNOWN) return closed('unknown');
  const blocks = r.values.network_interface ?? [];
  return networkAccess(r, blocks.map((_, i) => ({ address: blockAddress(r, i), levels: blockNsgLevels(r, i, index, nsg.unread) })), nsg);
}

const PUBLIC_ACCESS_ATTRS = ['public_network_access_enabled', 'public_network_access'];

function publicAccessFlag(r) {
  if (!PUBLIC_ACCESS_ATTRS.some((attr) => attr in r.values || attr in r.unknown)) return undefined;
  if (r.values.public_network_access_enabled === false || r.values.public_network_access === 'Disabled') return false;
  return PUBLIC_ACCESS_ATTRS.some((attr) => writtenButUnknown(r, attr)) ? null : true;
}

const NETWORK_RULE_BLOCKS = ['network_rules', 'network_acls', 'network_rule_set', 'network_rulesets'];

const deniesByDefault = (r) => NETWORK_RULE_BLOCKS.some((block) => r.values[block]?.[0]?.default_action === 'Deny');

const rulesUnread = (r) => NETWORK_RULE_BLOCKS.some((block) => writtenButUnknown(r, block) || (isWritten(r, block) && valueAt(r, `${block}.0.default_action`) === UNKNOWN));

function ruleBlocked(r, index) {
  return deniesByDefault(r) || referencing(index, r.address, 'azurerm_storage_account_network_rules').some((rules) => rules.values.default_action === 'Deny');
}

function endpointAccess(r, index) {
  const open = publicAccessFlag(r);
  if (open === undefined) return null;
  if (open === null) return closed('unknown');
  if (!open || ruleBlocked(r, index)) return closed();
  if (rulesUnread(r)) return closed('unknown');
  return opened(r, 'endpoint', '公開ネットワークアクセス', { basis: PUBLIC_ACCESS_ATTRS.some((attr) => isWritten(r, attr)) ? 'declared' : 'resolved' });
}

function serviceAccess(r, index) {
  const access = endpointAccess(r, index);
  if (access) return access;
  if (ruleBlocked(r, index)) return closed();
  return rulesUnread(r) ? closed('unknown') : opened(r, 'endpoint', '公開ネットワークアクセス', { basis: 'resolved' });
}

const PUBLIC_CONTAINERS = new Set(['blob', 'container']);

function anonymousContainers(r, index) {
  return referencing(index, r.address, 'azurerm_storage_container').filter((c) => PUBLIC_CONTAINERS.has(c.values.container_access_type));
}

function storageAccess(r, index) {
  const network = serviceAccess(r, index);
  if (network.state !== 'public') return network;
  const allowed = flag(r, 'allow_nested_items_to_be_public', false);
  const containers = anonymousContainers(r, index);
  if (allowed === null && containers.length) return closed('unknown');
  const acl = allowed ? containers.map((c) => ({ target: r.address, via: 'acl', ports: [], basis: 'declared', evidence: [{ text: '匿名アクセスのコンテナ', address: c.address }] })) : [];
  return { state: 'public', accesses: [...network.accesses, ...acl] };
}

function restrictionOpen(rule) {
  return (rule.action ?? 'Allow') === 'Allow' && (rule.ip_address === '0.0.0.0/0' || rule.service_tag === 'Internet');
}

function webAppAccess(r, index) {
  const network = serviceAccess(r, index);
  if (network.state !== 'public') return network;
  const site = r.values.site_config?.[0] ?? {};
  const denied = site.ip_restriction_default_action === 'Deny' && !(site.ip_restriction ?? []).some(restrictionOpen);
  return denied ? closed() : network;
}

const WIDE_START = '0.0.0.0';
const WIDE_END = '255.255.255.255';

function boundIs(rule, attrs, expected) {
  const value = attrs.map((attr) => valueAt(rule, attr)).find((v) => v != null);
  return value === UNKNOWN ? null : value === expected;
}

const isWideRule = (rule) => allOf([boundIs(rule, ['start_ip_address', 'start_ip'], WIDE_START), boundIs(rule, ['end_ip_address', 'end_ip'], WIDE_END)]);

function rulesOf(r, index, type, parentAttr) {
  const all = resourcesOfType(index, type).map((rule) => [rule, pointsAt(rule, parentAttr, r, index)]);
  const pick = (state) => all.filter(([, attached]) => attached === state).map(([rule]) => rule);
  return { rules: pick(true), maybe: pick(null) };
}

function firewallRuleAccess(type, parentAttr) {
  return (r, index) => {
    const access = publicAccessFlag(r);
    if (access === false) return closed();
    if (r.values.delegated_subnet_id != null || r.unknown.delegated_subnet_id === true) return closed();
    const { rules, maybe } = rulesOf(r, index, type, parentAttr);
    const wide = rules.find((rule) => isWideRule(rule) === true);
    if (!wide) return closed([...rules, ...maybe].some((rule) => isWideRule(rule) !== false) ? 'unknown' : 'private');
    return access === null ? closed('unknown') : opened(r, 'policy', 'ファイアウォール規則の全開放', { address: wide.address });
  };
}

function redisAccess(r, index) {
  if (r.values.subnet_id != null || r.unknown.subnet_id === true) return closed();
  const network = serviceAccess(r, index);
  if (network.state !== 'public') return network;
  const { rules, maybe } = rulesOf(r, index, 'azurerm_redis_firewall_rule', 'redis_cache_name');
  if (!rules.length && !maybe.length) return network;
  const wide = anyOf([...rules.map(isWideRule), ...maybe.map(() => null)]);
  return wide === null ? closed('unknown') : wide ? network : closed();
}

function cosmosAccess(r, index) {
  const network = serviceAccess(r, index);
  if (network.state !== 'public') return network;
  if (r.values.is_virtual_network_filter_enabled === true) return closed();
  if (['ip_range_filter', 'is_virtual_network_filter_enabled'].some((attr) => writtenButUnknown(r, attr))) return closed('unknown');
  const ranges = r.values.ip_range_filter ?? [];
  const filtered = [ranges].flat().filter(Boolean);
  return !filtered.length || filtered.some((x) => String(x).includes('0.0.0.0/0')) ? network : closed();
}

function registryAccess(r, index) {
  const network = serviceAccess(r, index);
  if (network.state !== 'public' || r.values.anonymous_pull_enabled !== true) return network;
  return { state: 'public', accesses: [...network.accesses, { target: r.address, via: 'acl', ports: [], basis: 'declared', evidence: [{ text: '匿名のプル', address: r.address }] }] };
}

function clusterAccess(r) {
  const privateCluster = flag(r, 'private_cluster_enabled', false);
  if (privateCluster === null) return closed('unknown');
  if (privateCluster) return closed();
  const ranges = r.values.api_server_access_profile?.[0]?.authorized_ip_ranges ?? [];
  return !ranges.length || ranges.some(isEverywhere) ? opened(r, 'endpoint', '公開 API サーバー', { basis: 'resolved' }) : closed();
}

function containerAppAccess(r, index) {
  const ingress = valueAt(r, 'ingress.0.external_enabled');
  if (ingress === UNKNOWN) return closed('unknown');
  if (ingress !== true) return closed();
  const environments = refsOfType(r.expressions.container_app_environment_id, index, 'azurerm_container_app_environment');
  const internal = environments.some((a) => index.get(a).values.internal_load_balancer_enabled === true);
  return internal ? closed() : opened(r, 'endpoint', '外部公開のイングレス');
}

function containerGroupAccess(r) {
  const type = valueAt(r, 'ip_address_type');
  if (type === UNKNOWN) return closed('unknown');
  if (type != null && type !== 'Public') return closed();
  const ports = (r.values.exposed_port ?? []).map((p) => ({ protocol: String(p.protocol ?? 'tcp').toLowerCase(), from: p.port, to: p.port }));
  return { state: 'public', accesses: [{ target: r.address, via: ports.length ? 'network' : 'endpoint', ports, basis: 'declared', evidence: [{ text: '公開 IP', address: r.address }] }] };
}

const PUBLIC_IP_ATTRS = new Set(['public_ip_address_id', 'public_ip_prefix_id']);
const FRONTEND_BLOCKS = ['frontend_ip_configuration', 'ip_configuration'];

function publicIpsWritten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(publicIpsWritten);
  if (tree == null || typeof tree !== 'object') return [];
  return Object.entries(tree).flatMap(([key, value]) => (PUBLIC_IP_ATTRS.has(key) ? [value] : publicIpsWritten(value)));
}

const isWrittenExpr = (expr) => 'references' in (expr ?? {}) || Boolean(expr?.constant_value);

function isPlannedPublicIp(text, index) {
  return [PUBLIC_IP, PUBLIC_IP_PREFIX].flatMap((type) => resourcesOfType(index, type)).some((ip) => String(ip.values.id).toLowerCase() === text.toLowerCase());
}

function frontendAccess(r, index) {
  const texts = publicIpsWritten(r.values).filter((v) => typeof v === 'string' && v !== '');
  if (hasPublicIpRef(r, index) || texts.some((text) => isPlannedPublicIp(text, index))) return opened(r, 'endpoint', '公開 IP', { basis: 'resolved' });
  const unread = FRONTEND_BLOCKS.some((block) => r.unknown[block] === true) || publicIpsWritten(r.expressions).some(isWrittenExpr);
  return closed(texts.length || unread ? 'unknown' : 'private');
}

const alwaysPublic = (r) => opened(r, 'endpoint', '公開エンドポイント', { basis: 'resolved' });

function apiManagementAccess(r, index) {
  if (r.values.virtual_network_type === 'Internal') return closed();
  return serviceAccess(r, index);
}

const managedInstanceAccess = (r) => {
  const open = flag(r, 'public_data_endpoint_enabled', false);
  if (open === null) return closed('unknown');
  return open ? opened(r, 'endpoint', '公開データエンドポイント') : closed();
};

const VM_TYPES = ['azurerm_linux_virtual_machine', 'azurerm_windows_virtual_machine', 'azurerm_virtual_machine'];
const SCALE_SET_TYPES = ['azurerm_linux_virtual_machine_scale_set', 'azurerm_windows_virtual_machine_scale_set', 'azurerm_orchestrated_virtual_machine_scale_set'];
const WEB_APP_TYPES = ['azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_linux_function_app', 'azurerm_windows_function_app', 'azurerm_logic_app_standard', 'azurerm_function_app_flex_consumption', 'azurerm_app_service', 'azurerm_function_app'];
const FRONTEND_TYPES = ['azurerm_lb', 'azurerm_application_gateway', 'azurerm_bastion_host', 'azurerm_firewall', 'azurerm_virtual_network_gateway'];
const EDGE_TYPES = ['azurerm_frontdoor', 'azurerm_cdn_frontdoor_profile', 'azurerm_cdn_profile', 'azurerm_traffic_manager_profile'];

const table = (types, reader) => Object.fromEntries(types.map((type) => [type, reader]));

const READERS = Object.freeze({
  ...table(VM_TYPES, (r, index, nsg) => vmAccess(r, index, nsg)),
  ...table(SCALE_SET_TYPES, (r, index, nsg) => scaleSetAccess(r, index, nsg)),
  ...table(WEB_APP_TYPES, webAppAccess),
  ...table(FRONTEND_TYPES, frontendAccess),
  ...table(EDGE_TYPES, alwaysPublic),
  azurerm_storage_account: storageAccess,
  azurerm_cosmosdb_account: cosmosAccess,
  azurerm_container_registry: registryAccess,
  azurerm_redis_cache: redisAccess,
  azurerm_kubernetes_cluster: clusterAccess,
  azurerm_container_app: containerAppAccess,
  azurerm_container_group: containerGroupAccess,
  azurerm_api_management: apiManagementAccess,
  azurerm_mssql_managed_instance: managedInstanceAccess,
  azurerm_mssql_server: firewallRuleAccess('azurerm_mssql_firewall_rule', 'server_id'),
  azurerm_sql_server: firewallRuleAccess('azurerm_sql_firewall_rule', 'server_name'),
  azurerm_postgresql_flexible_server: firewallRuleAccess('azurerm_postgresql_flexible_server_firewall_rule', 'server_id'),
  azurerm_postgresql_server: firewallRuleAccess('azurerm_postgresql_firewall_rule', 'server_name'),
  azurerm_mysql_flexible_server: firewallRuleAccess('azurerm_mysql_flexible_server_firewall_rule', 'server_name'),
  azurerm_mysql_server: firewallRuleAccess('azurerm_mysql_firewall_rule', 'server_name'),
  azurerm_mariadb_server: firewallRuleAccess('azurerm_mariadb_firewall_rule', 'server_name'),
  azurerm_synapse_workspace: firewallRuleAccess('azurerm_synapse_firewall_rule', 'synapse_workspace_id'),
  azurerm_cosmosdb_postgresql_cluster: firewallRuleAccess('azurerm_cosmosdb_postgresql_firewall_rule', 'cluster_id'),
  azurerm_mongo_cluster: firewallRuleAccess('azurerm_mongo_cluster_firewall_rule', 'mongo_cluster_id'),
});

const NO_ADDRESS = new Set(['azurerm_private_endpoint', 'azurerm_nat_gateway', 'azurerm_kubernetes_cluster_node_pool', 'azurerm_app_service_environment_v3', 'azurerm_container_app_environment']);

function accessOf(r, index, nsg) {
  const read = READERS[r.type];
  if (read) return read(r, index, nsg);
  const generic = endpointAccess(r, index);
  if (generic) return generic;
  if (!subnetsOf(r, index).length) return null;
  return NO_ADDRESS.has(r.type) ? closed() : closed('unknown');
}

export function exposureOf(nodeResources, index) {
  const nsg = nsgContext(index);
  const results = nodeResources.flatMap((r) => {
    const result = accessOf(r, index, nsg);
    return result ? [[r.address, result]] : [];
  });
  return { states: new Map(results.map(([id, { state }]) => [id, state])), accesses: results.flatMap(([, { accesses = [] }]) => accesses) };
}

