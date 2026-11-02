// 抽出（公開の状態）: インターネットから届くかを、Azure の規則で解決して事実にする。
// VM は「外部アドレスのある NIC の、サブネットと NIC の両方の NSG が許可している」ときに届く。NIC ごとに読み、どれかが届けば届く。NSG が付いていなければ全ポートが通る。
// PaaS は public_network_access と既定の拒否、データベースはファイアウォールの規則で読む。
// どれかが読めなければ unknown にする。良し悪しは決めない（evaluate/ が決める）。
import { allRefsOf, blocksOf, referencing, refsOfType, resourcesOfType, UNKNOWN, valueAt } from '../plan.mjs';
import { blockNsgLevels, nicNsgLevels, nicsOf, normalizeNsgRules, subnetsOf, unreadNsgs } from './network.mjs';
import { pointsAt } from './resource-id.mjs';

const PUBLIC_IP = 'azurerm_public_ip';
const PUBLIC_IP_PREFIX = 'azurerm_public_ip_prefix';
const EVERYWHERE_CIDRS = new Set(['0.0.0.0/0', '::/0']);
const ALL_PORTS = Object.freeze({ protocol: '-1', from: 0, to: 65535 });

function anyOf(values) {
  if (values.some((v) => v === true)) return true;
  return values.some((v) => v === null) ? null : false;
}

function allOf(values) {
  if (values.some((v) => v === false)) return false;
  return values.some((v) => v === null) ? null : true;
}

const isWritten = (r, attr) => attr.split('.')[0] in (r.expressions ?? {});

/**
 * 真偽の属性。書かれていなければ Azure の既定の fallback で、書かれていて値が決まらなければ null（読めない）
 * プロバイダが computed にしている属性は、書かれていないと plan では unknown になる
 */
function flag(r, attr, fallback) {
  const value = valueAt(r, attr);
  if (value === UNKNOWN) return isWritten(r, attr) ? null : fallback;
  return value == null ? fallback : value === true;
}

const closed = (state = 'private') => ({ state });

const opened = (r, via, text, { address = r.address, ports = [], basis = 'declared' } = {}) => ({
  state: 'public',
  accesses: [{ target: r.address, via, ports, basis, evidence: [{ text, address }] }],
});

// ---------- 外部アドレス ----------

const hasPublicIpRef = (r, index) => allRefsOf(r.expressions, index).some((a) => [PUBLIC_IP, PUBLIC_IP_PREFIX].includes(index.get(a).type)) || natPublicIp(r, index);

/** NIC の外部アドレス。IP 構成のどれかが public_ip を持つか。値が未確定で参照も無ければ読めない */
function nicAddress(nic, index) {
  if (hasPublicIpRef(nic, index)) return true;
  if (blocksOf(nic.values.ip_configuration).some((c) => typeof c.public_ip_address_id === 'string' && c.public_ip_address_id !== '')) return true;
  const unknown = nic.unknown.ip_configuration ?? [];
  return unknown === true || unknown.some((c) => c === true || c?.public_ip_address_id === true) ? null : false;
}

/** NAT Gateway の公開 IP は別のリソースで関連付ける */
const natPublicIp = (r, index) => referencing(index, r.address, 'azurerm_nat_gateway_public_ip_association').length > 0;

/** スケールセットの NIC はブロックで書かれ、外部アドレスも中のブロック。読めないブロックや構成があれば null */
function blockAddress(r, i) {
  const path = `network_interface.${i}.ip_configuration`;
  const configs = r.values.network_interface[i] == null ? UNKNOWN : valueAt(r, path);
  if (configs === UNKNOWN) return null;
  return anyOf((configs ?? []).map((config, j) => {
    const ip = config == null ? UNKNOWN : valueAt(r, `${path}.${j}.public_ip_address`);
    return ip === UNKNOWN ? null : (ip ?? []).length > 0;
  }));
}

// ---------- NSG ----------

function nsgContext(index) {
  const rules = normalizeNsgRules(index);
  return { rules, unread: unreadNsgs(index), openIn: (nsgs) => rules.filter((rule) => nsgs.includes(rule.nsg) && rule.cidrs.some((c) => EVERYWHERE_CIDRS.has(c))) };
}

const overlaps = (a, b) => a.from <= b.to && b.from <= a.to && (a.protocol === '-1' || b.protocol === '-1' || a.protocol === b.protocol);

/**
 * NSG で開いているポート。NSG の無い段は全部通し、読めた段が閉じていれば、読めない段があっても届かない。
 * @returns {{ open: boolean|null, ports: object[], rules: object[] }} 開いたポートがあって読めない段もあれば open は null
 */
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

/**
 * NIC ごとの通り道のうち、外から届くもの。外部アドレスの無い NIC の NSG は効かない
 * @param {Array<{ address: boolean|null, levels: object }>} paths
 */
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

// 列に書かれているのに指す先の読めない NIC。外部アドレスも NSG も読めない
const UNREAD_PATH = Object.freeze({ address: null, levels: { nic: { state: 'unread', nsgs: [] }, subnet: { state: 'unread', nsgs: [] } } });

function vmAccess(r, index, nsg) {
  const nics = nicsOf(r, index).map((a) => index.get(a));
  // 別のスタックの NIC は読めない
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

// ---------- PaaS ----------

const PUBLIC_ACCESS_ATTRS = ['public_network_access_enabled', 'public_network_access'];

/** public_network_access_enabled（真偽）と public_network_access（Enabled / Disabled）。両方を持つ種類もある。属性の無い種類は undefined */
function publicAccessFlag(r) {
  if (!PUBLIC_ACCESS_ATTRS.some((attr) => attr in r.values || attr in r.unknown)) return undefined;
  if (r.values.public_network_access_enabled === false || r.values.public_network_access === 'Disabled') return false;
  return PUBLIC_ACCESS_ATTRS.some((attr) => isWritten(r, attr) && valueAt(r, attr) === UNKNOWN) ? null : true;
}

// ネットワークの規則を書く属性。Azure の PaaS で名前が違うだけで、どれも default_action を持つ
const NETWORK_RULE_BLOCKS = ['network_rules', 'network_acls', 'network_rule_set', 'network_rulesets'];

const deniesByDefault = (r) => NETWORK_RULE_BLOCKS.some((block) => r.values[block]?.[0]?.default_action === 'Deny');

/** 書かれたネットワークの規則が未確定か。書かれていない規則は plan で未確定でも既定のまま */
const rulesUnread = (r) => NETWORK_RULE_BLOCKS.some((block) => isWritten(r, block) && (r.unknown?.[block] === true || valueAt(r, `${block}.0.default_action`) === UNKNOWN));

/** 既定の拒否で閉じているか。別のリソースの network_rules も読む */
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

/** 公開の属性を必ず持つ種類。ほかの IaC で書かれていなければ、Azure の既定で開いている */
function serviceAccess(r, index) {
  const access = endpointAccess(r, index);
  if (access) return access;
  if (ruleBlocked(r, index)) return closed();
  return rulesUnread(r) ? closed('unknown') : opened(r, 'endpoint', '公開ネットワークアクセス', { basis: 'resolved' });
}

const PUBLIC_CONTAINERS = new Set(['blob', 'container']);

/** 匿名で読めるコンテナ。アカウントの許可と、コンテナの指定の両方が要る */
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

/** Web App の受信の制限。既定が拒否なら、全開放の規則があるときだけ届く */
function webAppAccess(r, index) {
  const network = serviceAccess(r, index);
  if (network.state !== 'public') return network;
  const site = r.values.site_config?.[0] ?? {};
  const denied = site.ip_restriction_default_action === 'Deny' && !(site.ip_restriction ?? []).some(restrictionOpen);
  return denied ? closed() : network;
}

const WIDE_START = '0.0.0.0';
const WIDE_END = '255.255.255.255';

/** 範囲の端の値が expected か。true / false / null（読めない） */
function boundIs(rule, attrs, expected) {
  const value = attrs.map((attr) => valueAt(rule, attr)).find((v) => v != null);
  return value === UNKNOWN ? null : value === expected;
}

/** 全アドレスを許可するファイアウォールの規則か。true / false / null（読めない）。0.0.0.0 だけの規則は Azure 内のサービスの許可で、インターネットは含まない */
const isWideRule = (rule) => allOf([boundIs(rule, ['start_ip_address', 'start_ip'], WIDE_START), boundIs(rule, ['end_ip_address', 'end_ip'], WIDE_END)]);

/** ファイアウォールの規則を、この親のもの（rules）と、親が読めずこの親のものかもしれないもの（maybe）に分ける */
function rulesOf(r, index, type, parentAttr) {
  const all = resourcesOfType(index, type).map((rule) => [rule, pointsAt(rule, parentAttr, r, index)]);
  const pick = (state) => all.filter(([, attached]) => attached === state).map(([rule]) => rule);
  return { rules: pick(true), maybe: pick(null) };
}

/** 既定で閉じていて、規則で開ける種類。parentAttr は規則の親を指す属性 */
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

/** 既定で開いていて、規則を 1 つでも書くと絞られる種類 */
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
  if (['ip_range_filter', 'is_virtual_network_filter_enabled'].some((attr) => isWritten(r, attr) && valueAt(r, attr) === UNKNOWN)) return closed('unknown');
  const ranges = r.values.ip_range_filter ?? [];
  const filtered = [ranges].flat().filter(Boolean);
  return !filtered.length || filtered.some((x) => String(x).includes('0.0.0.0/0')) ? network : closed();
}

function registryAccess(r, index) {
  const network = serviceAccess(r, index);
  if (network.state !== 'public' || r.values.anonymous_pull_enabled !== true) return network;
  return { state: 'public', accesses: [...network.accesses, { target: r.address, via: 'acl', ports: [], basis: 'declared', evidence: [{ text: '匿名のプル', address: r.address }] }] };
}

/** API サーバーは private_cluster でなければ公開で、CIDR の指定が無ければ全開放 */
function clusterAccess(r) {
  const privateCluster = flag(r, 'private_cluster_enabled', false);
  if (privateCluster === null) return closed('unknown');
  if (privateCluster) return closed();
  const ranges = r.values.api_server_access_profile?.[0]?.authorized_ip_ranges ?? [];
  return !ranges.length || ranges.some((c) => EVERYWHERE_CIDRS.has(c)) ? opened(r, 'endpoint', '公開 API サーバー', { basis: 'resolved' }) : closed();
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

// 外部アドレスを指す属性と、それを持つブロック
const PUBLIC_IP_ATTRS = new Set(['public_ip_address_id', 'public_ip_prefix_id']);
const FRONTEND_BLOCKS = ['frontend_ip_configuration', 'ip_configuration'];

/** 値か式の木の中で、外部アドレスの属性に書かれたもの。prefix は書かなくても未確定になるので、未確定の印は見ない */
function publicIpsWritten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(publicIpsWritten);
  if (tree == null || typeof tree !== 'object') return [];
  return Object.entries(tree).flatMap(([key, value]) => (PUBLIC_IP_ATTRS.has(key) ? [value] : publicIpsWritten(value)));
}

const isWrittenExpr = (expr) => 'references' in (expr ?? {}) || Boolean(expr?.constant_value);

/** plan の中の外部アドレスの ID か。ID は大文字と小文字を区別しない */
function isPlannedPublicIp(text, index) {
  return [PUBLIC_IP, PUBLIC_IP_PREFIX].flatMap((type) => resourcesOfType(index, type)).some((ip) => String(ip.values.id).toLowerCase() === text.toLowerCase());
}

/** 入口の種類。plan の中の外部アドレスを指していれば届く。書かれていなければ内部向け。plan の外の ID や読めない値は、どちらとも言えない */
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

// 種類ごとの読み方。ここに無い種類は public_network_access の属性を読む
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

// VNet の中に置いても、外から直接は届かない種類
const NO_ADDRESS = new Set(['azurerm_private_endpoint', 'azurerm_nat_gateway', 'azurerm_kubernetes_cluster_node_pool', 'azurerm_app_service_environment_v3', 'azurerm_container_app_environment']);

function accessOf(r, index, nsg) {
  const read = READERS[r.type];
  if (read) return read(r, index, nsg);
  const generic = endpointAccess(r, index);
  if (generic) return generic;
  if (!subnetsOf(r, index).length) return null;
  return NO_ADDRESS.has(r.type) ? closed() : closed('unknown');
}

/**
 * @param {object[]} nodeResources 図に出すリソース
 * @param {Map<string, object>} index
 * @returns {{ states: Map<string, 'public'|'private'|'unknown'>, accesses: object[] }}
 */
export function exposureOf(nodeResources, index) {
  const nsg = nsgContext(index);
  const results = nodeResources.flatMap((r) => {
    const result = accessOf(r, index, nsg);
    return result ? [[r.address, result]] : [];
  });
  return { states: new Map(results.map(([id, { state }]) => [id, state])), accesses: results.flatMap(([, { accesses = [] }]) => accesses) };
}

