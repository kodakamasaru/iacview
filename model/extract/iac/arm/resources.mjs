// 入口（ARM）: 実体の一覧を中間形のリソースにする。ARM は 1 つの種類にまとまり、Terraform は別のリソースに分かれるものは、
// Terraform と同じ事実になるように分解する（サブネット、NSG の規則、関連付けなど）。
// 参照は ARM の ID をアドレスに解決する。テンプレートの外の実体は、Terraform のデータソースと同じ形で残す。
import { attributesOf } from './attributes.mjs';
import { isOpen, Named, Ref, Reference, SUBSCRIPTION } from './expressions.mjs';
import { BUILT_IN_ROLES } from './roles.mjs';
import { DEPLOYMENT_GROUP } from './template.mjs';
import { isContainer, rowOf, UNREAD_PREFIX } from '../../azure/arm-types.mjs';

const GROUP = 'Microsoft.Resources/resourceGroups';
const ROLE_DEFINITION = 'Microsoft.Authorization/roleDefinitions';
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// 文字列の ID の、プロバイダより後ろ
const RESOURCE_ID = /\/providers\/([\w.]+)\/([^|]+)$/;
// 値を伏せる属性。azurerm の schema の sensitive の名前に合わせる。ブロックならその中のすべて
const SENSITIVE_ATTR = /password|passphrase|secret|private_key|(?<!public|shard|ssh|reuse)_key$|(?:^|_)token|connection_string|sas_|signature|credential|secure_value|secure_environment|sensitive_environment|protected_settings|custom_data|kube_config|base64|pfx|(?:^|_)certificate(?:$|_pem|_content)|script_content|magic_code|auth_code|trigger_url|custom_keys|trusted_ca|root_ca/;
// 属性の名前が value だけで、種類で秘密と決まるもの
const SENSITIVE_VALUE_TYPES = new Set(['azurerm_key_vault_secret', 'azurerm_api_management_named_value']);

const safeName = (text) => text.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'resource';
const lastName = ({ name, names }) => (isOpen(name) ? name : names.at(-1));
const EXPRESSION_PART = /(?:uniqueString|guid|parameters|variables|reference|resourceGroup|subscription|deployment|concat|toLower|if|unread)\(.*\)/;
/** アドレスの名前。式の名前は読める部分だけを使う（st + uniqueString(...) は st）。無ければ種類の名前 */
const addressName = ({ names, armType }) => names.map((name) => name.replace(EXPRESSION_PART, '')).filter(Boolean).join('_') || armType.split('/').at(-1);
const groupRef = (scope) => new Ref(GROUP, [scope === '' ? DEPLOYMENT_GROUP : scope], 'subscription');
const selfRef = (instance) => new Ref(instance.armType, instance.names, instance.scope);
const isGroupScope = (scope) => scope !== 'subscription' && scope !== 'tenant';

/** a/b/c の形の種類と名前から、up 段上の親の ID */
function ancestor({ armType, names, scope }, up) {
  return new Ref(armType.split('/').slice(0, -up).join('/'), names.slice(0, -up), scope);
}

/** Microsoft.Storage/storageAccounts/name の形の文字列（Bicep の scope の出力）も ID として読む */
function refFromText(text, scope = '') {
  const id = String(text).match(RESOURCE_ID);
  const [namespace, ...parts] = id ? [id[1], ...id[2].split('/')] : String(text).split('/');
  if (!/^[A-Z][\w]*\.[\w.]+$/.test(namespace) || parts.length < 2 || parts.length % 2) return null;
  const types = parts.filter((_, i) => i % 2 === 0);
  return new Ref([namespace, ...types].join('/'), parts.filter((_, i) => i % 2 === 1), scope);
}

// ---------- 分解 ----------

const isList = (value) => Array.isArray(value);

// 本体の中に書かれた子。子の種類と同じ扱いにするので、別に書いても同じ結果になる
const INLINE_CHILDREN = Object.freeze({
  'microsoft.network/virtualnetworks': [['subnets', 'Microsoft.Network/virtualNetworks/subnets']],
  'microsoft.network/networksecuritygroups': [['securityRules', 'Microsoft.Network/networkSecurityGroups/securityRules']],
  'microsoft.network/loadbalancers': [['backendAddressPools', 'Microsoft.Network/loadBalancers/backendAddressPools']],
  'microsoft.network/trafficmanagerprofiles': [['endpoints', 'Microsoft.Network/trafficManagerProfiles/azureEndpoints', (e) => /azureEndpoints$/i.test(String(e.type))]],
  'microsoft.containerservice/managedclusters': [['agentPoolProfiles', 'Microsoft.ContainerService/managedClusters/agentPools', (_, i) => i > 0]],
});

function childOf(instance, armType, element) {
  const { name, properties, ...rest } = element;
  return { ...instance, armType, names: [...instance.names, isOpen(name) ? name.text : String(name)], name, target: undefined, identity: undefined, tags: undefined, sku: undefined, kind: undefined, zones: undefined, location: undefined, symbol: '', properties: properties ?? rest };
}

/** 本体に書かれた子を分ける。子を書いた配列が読めなければ、未確定の属性として本体に残す */
function splitChildren(instance, inlineIds) {
  const rows = INLINE_CHILDREN[instance.armType.toLowerCase()] ?? [];
  const children = rows.flatMap(([prop, armType, keep = () => true]) => {
    const list = instance.properties[prop];
    if (!isList(list)) return [];
    return list.flatMap((element, i) => {
      if (!keep(element, i)) return [];
      const child = childOf(instance, armType, element);
      inlineIds.set(`${referenceKey(selfRef(instance))}|${prop}|${i}`, selfRef(child));
      return [child];
    });
  });
  const dropped = new Set(rows.filter(([prop]) => isList(instance.properties[prop])).map(([prop]) => prop));
  // AKS の先頭のプールは本体の default_node_pool に残る
  const kept = Object.fromEntries(Object.entries(instance.properties).filter(([key]) => !dropped.has(key) || key === 'agentPoolProfiles'));
  return { children, body: { ...instance, properties: kept } };
}

const association = (type, name, attrs) => ({ type, name, attrs });
const idOf = (value) => value?.id;

function subnetParts(instance) {
  const { networkSecurityGroup, natGateway, routeTable, ...properties } = instance.properties;
  const subnet_id = selfRef(instance);
  const name = addressName(instance);
  return {
    properties,
    parts: [
      ...(networkSecurityGroup ? [association('azurerm_subnet_network_security_group_association', name, { subnet_id, network_security_group_id: idOf(networkSecurityGroup) })] : []),
      ...(natGateway ? [association('azurerm_subnet_nat_gateway_association', name, { subnet_id, nat_gateway_id: idOf(natGateway) })] : []),
      ...(routeTable ? [association('azurerm_subnet_route_table_association', name, { subnet_id, route_table_id: idOf(routeTable) })] : []),
    ],
  };
}

const POOLS = [['loadBalancerBackendAddressPools', 'azurerm_network_interface_backend_address_pool_association'], ['applicationGatewayBackendAddressPools', 'azurerm_network_interface_application_gateway_backend_address_pool_association']];

/** NIC の関連付け。IP 構成の中に書かれたプールと ASG を、別の関連付けにする */
function nicParts(instance) {
  const { networkSecurityGroup, ipConfigurations, ...properties } = instance.properties;
  const network_interface_id = selfRef(instance);
  const name = addressName(instance);
  const configs = isList(ipConfigurations) ? ipConfigurations : [];
  const parts = configs.flatMap((config) => {
    const inner = config.properties ?? {};
    const ip_configuration_name = config.name;
    const pools = POOLS.flatMap(([prop, type]) => (isList(inner[prop]) ? inner[prop] : []).map((pool, i) => association(type, `${name}_${i}`, { network_interface_id, ip_configuration_name, backend_address_pool_id: idOf(pool) })));
    const groups = (isList(inner.applicationSecurityGroups) ? inner.applicationSecurityGroups : []).map((group, i) => association('azurerm_network_interface_application_security_group_association', `${name}_${i}`, { network_interface_id, application_security_group_id: idOf(group) }));
    return [...pools, ...groups];
  });
  const stripped = configs.map((config) => {
    const { loadBalancerBackendAddressPools, applicationGatewayBackendAddressPools, applicationSecurityGroups, ...inner } = config.properties ?? {};
    return { ...config, properties: inner };
  });
  return {
    properties: { ...properties, ipConfigurations: isList(ipConfigurations) ? stripped : ipConfigurations },
    parts: [...(networkSecurityGroup ? [association('azurerm_network_interface_security_group_association', name, { network_interface_id, network_security_group_id: idOf(networkSecurityGroup) })] : []), ...parts],
  };
}

/** NAT Gateway の公開 IP は別のリソースで関連付ける */
function natParts(instance) {
  const { publicIpAddresses, publicIpPrefixes, ...properties } = instance.properties;
  const nat_gateway_id = selfRef(instance);
  const name = addressName(instance);
  const parts = [
    ...(isList(publicIpAddresses) ? publicIpAddresses : []).map((ip, i) => association('azurerm_nat_gateway_public_ip_association', `${name}_${i}`, { nat_gateway_id, public_ip_address_id: idOf(ip) })),
    ...(isList(publicIpPrefixes) ? publicIpPrefixes : []).map((prefix, i) => association('azurerm_nat_gateway_public_ip_prefix_association', `${name}_${i}`, { nat_gateway_id, public_ip_prefix_id: idOf(prefix) })),
  ];
  return { properties, parts };
}

const PARTS = Object.freeze({
  'microsoft.network/virtualnetworks/subnets': subnetParts,
  'microsoft.network/networkinterfaces': nicParts,
  'microsoft.network/natgateways': natParts,
});

/** 分解で作る関連付けの種類 */
export const DERIVED_TYPES = Object.freeze([
  'azurerm_subnet_network_security_group_association', 'azurerm_subnet_nat_gateway_association', 'azurerm_subnet_route_table_association',
  ...POOLS.map(([, type]) => type), 'azurerm_network_interface_application_security_group_association', 'azurerm_network_interface_security_group_association',
  'azurerm_nat_gateway_public_ip_association', 'azurerm_nat_gateway_public_ip_prefix_association',
]);

// ---------- 属性 ----------

// 本体の scope を書く属性。ARM ではリソースの外側の scope、Terraform では属性
const TARGET_ATTRS = Object.freeze({ azurerm_role_assignment: 'scope', azurerm_policy_assignment: 'scope', azurerm_role_definition: 'scope', azurerm_monitor_diagnostic_setting: 'target_resource_id', azurerm_eventgrid_event_subscription: 'scope' });

function targetOf(instance) {
  const { target, level } = instance;
  if (target !== undefined) return isOpen(target) ? target : (refFromText(target, instance.scope) ?? target);
  if (level === 'subscription') return SUBSCRIPTION;
  return level === 'tenant' ? undefined : groupRef(level);
}

/** 組み込みロールは名前に、テンプレートのロールは参照に、読めなければ未確定のまま */
function roleAttrs({ properties }, customRoles) {
  const { roleDefinitionId: id, principalId } = properties;
  const text = id instanceof Ref ? id.names.at(-1) : isOpen(id) ? null : String(id);
  const guid = text?.match(GUID)?.[0].toLowerCase();
  const named = guid && !customRoles.has(guid) ? BUILT_IN_ROLES[guid] : undefined;
  if (named) return { principal_id: principalId, role_definition_name: named };
  if (id instanceof Ref && !customRoles.has(String(text).toLowerCase())) return { principal_id: principalId, role_definition_id: text };
  return { principal_id: principalId, role_definition_id: id };
}

function identityAttrs(identity) {
  if (identity === undefined) return {};
  if (typeof identity.type === 'string' && identity.type.toLowerCase() === 'none') return {};
  const { type, ids } = identity;
  return { identity: [{ type, identity_ids: ids }] };
}

/** ID で親を指す子と、別の実体に付くものは、Terraform でもリソースグループを書かない */
function commonAttrs(instance, row, type) {
  const { location, tags, zones, scope } = instance;
  const byParentId = row.parent && !row.parent.endsWith('_name');
  const group = isGroupScope(scope) && !byParentId && !TARGET_ATTRS[type] && instance.armType.toLowerCase() !== GROUP.toLowerCase();
  return {
    name: lastName(instance),
    ...(location === undefined ? {} : { location }),
    ...(tags === undefined ? {} : { tags }),
    ...(zones === undefined ? {} : { zones }),
    ...(group ? { resource_group_name: new Named(scope === '' ? DEPLOYMENT_GROUP : scope, groupRef(scope)) } : {}),
    ...identityAttrs(instance.identity),
  };
}

function parentAttrs(instance, { parent, up }) {
  if (!parent) return {};
  const ref = ancestor(instance, up);
  return { [parent]: parent.endsWith('_name') ? new Named(ref.names.at(-1), ref) : ref };
}

/** 1 つの実体を、中間形の下書きにする。ids はこの実体を指す ID */
function convert(instance, context) {
  const row = rowOf(instance.armType);
  if (isContainer(instance.armType)) return [];
  const name = addressName(instance);
  if (!row) return [{ type: `${UNREAD_PREFIX}${safeName(instance.armType).toLowerCase()}`, name, attrs: { name: lastName(instance) } }];
  const { children, body } = splitChildren(instance, context.inlineIds);
  const { properties, parts = [] } = PARTS[instance.armType.toLowerCase()]?.(body) ?? { properties: body.properties };
  const resolved = { ...body, properties };
  const type = typeof row.type === 'function' ? row.type(instance) : row.type;
  const targetAttr = TARGET_ATTRS[type];
  const attrs = {
    ...commonAttrs(instance, row, type),
    ...parentAttrs(instance, row),
    ...(type === 'azurerm_role_assignment' ? {} : attributesOf(type, resolved)),
    ...(type === 'azurerm_role_assignment' ? roleAttrs(instance, context.customRoles) : {}),
    ...(targetAttr ? { [targetAttr]: targetOf(instance) } : {}),
  };
  return [{ type, name, attrs, id: selfRef(instance) }, ...parts, ...children.flatMap((child) => convert(child, context))];
}

/** Web App の設定は子リソースにも書ける。本体に書いたのと同じにする */
function withSiteSettings(instances) {
  const isConfig = (i) => i.armType.toLowerCase() === 'microsoft.web/sites/config';
  const configs = instances.filter(isConfig);
  if (!configs.length) return instances;
  return instances.filter((i) => !isConfig(i)).map((i) => {
    const own = configs.filter((c) => i.armType.toLowerCase() === 'microsoft.web/sites' && c.names[0] === i.names[0]);
    return own.reduce((site, config) => {
      const siteConfig = site.properties.siteConfig ?? {};
      const settings = config.names[1]?.toLowerCase() === 'appsettings' ? { appSettings: Object.entries(config.properties).map(([name, value]) => ({ name, value })) } : config.properties;
      return { ...site, properties: { ...site.properties, siteConfig: { ...siteConfig, ...settings } } };
    }, i);
  });
}

// ---------- 参照の解決 ----------

const referenceKey = ({ type, names, scope }) => `${scope}|${type}/${names.join('/')}`.toLowerCase();
const pathKey = ({ type, names }) => `${type}/${names.join('/')}`.toLowerCase();

function addressBook(drafts, inlineIds) {
  const exact = new Map(drafts.filter((d) => d.id).map((d) => [referenceKey(d.id), d]));
  const byPath = Map.groupBy(drafts.filter((d) => d.id), (d) => pathKey(d.id));
  const external = new Map();

  const declared = (ref) => {
    if (ref.type.split('/').length !== ref.names.length + 1) return undefined;
    const same = byPath.get(pathKey(ref)) ?? [];
    return exact.get(referenceKey(ref)) ?? (same.length === 1 ? same[0] : undefined);
  };

  /** テンプレートの外の実体。Terraform のデータソースと同じ形 */
  function externalOf(ref) {
    const row = rowOf(ref.type);
    if (!row) return null;
    const key = referenceKey(ref);
    if (!external.has(key)) external.set(key, { type: typeof row.type === 'function' ? row.type({ properties: {} }) : row.type, name: addressName({ names: ref.names, armType: ref.type }), mode: 'data', attrs: { name: ref.names.at(-1) } });
    return external.get(key);
  }

  /** ARM の中の部分（LB のフロントエンドなど）は、持ち主のリソースを指す。Terraform の属性の参照と同じ */
  function draftOf(ref) {
    const owners = ref.type.split('/').slice(1).map((_, i) => ancestorOf(ref, i));
    return owners.map(declared).find(Boolean) ?? owners.filter((o) => !isContainer(o.type)).map(externalOf).find(Boolean) ?? null;
  }

  const refsOfOpen = (open) => {
    if (open instanceof Reference && typeof open.path[1] === 'number') {
      const inline = inlineIds.get(`${referenceKey(open.target)}|${open.path[0]}|${open.path[1]}`);
      if (inline) return [inline];
    }
    if (open instanceof Ref || open instanceof Reference || open instanceof Named) return open.refs;
    const parsed = refFromText(open.text);
    return parsed ? [parsed] : open.refs;
  };

  return { external, addressesOf: (open) => [...new Set(refsOfOpen(open).map(draftOf).filter(Boolean))] };
}

const ancestorOf = ({ type, names, scope }, up) => (up === 0 ? new Ref(type, names, scope) : new Ref(type.split('/').slice(0, -up).join('/'), names.slice(0, -up), scope));

const isBlock = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !isOpen(value);

/** 属性の木を plan の values / expressions / after_unknown に分ける */
function splitter(addressesOf, addressOf, self) {
  const references = (open) => ({ references: addressesOf(open).filter((d) => d !== self).map((d) => `${addressOf(d)}.id`) });
  const isSensitive = (attr) => SENSITIVE_ATTR.test(attr) || (attr === 'value' && SENSITIVE_VALUE_TYPES.has(self.type));

  /** hidden は秘密の属性の中か */
  function splitValue(value, attr, hidden = false) {
    if (value instanceof Named) return { value: value.value, expr: references(value), unknown: false };
    if (isOpen(value)) return { expr: references(value), unknown: true };
    if (Array.isArray(value)) {
      const items = value.map((item) => splitValue(item, attr, hidden));
      if (value.length && value.every(isBlock)) return { value: items.map((i) => i.value), expr: items.map((i) => i.expr), unknown: items.map((i) => i.unknown) };
      const refs = items.flatMap((i) => i.expr.references ?? []);
      return { value: items.map((i) => i.value ?? null), expr: refs.length ? { references: refs } : { constant_value: value }, unknown: items.map((i) => i.unknown) };
    }
    if (isBlock(value)) {
      const parts = Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, splitValue(v, k, hidden || isSensitive(k))]);
      const merged = (pick) => Object.fromEntries(parts.flatMap(([k, part]) => (pick(part) === undefined ? [] : [[k, pick(part)]])));
      return { value: merged((p) => p.value), expr: merged((p) => p.expr), unknown: merged((p) => p.unknown || undefined) };
    }
    // 真偽値は秘密を運ばない設定（disable_password_authentication など）
    if (hidden && value != null && typeof value !== 'boolean') return { value: '(sensitive)', expr: {}, unknown: false };
    return { value, expr: { constant_value: value }, unknown: false };
  }
  return splitValue;
}

/**
 * @param {object[]} instances template.mjs の実体
 * @returns {object[]} toPlan に渡すリソース
 */
export function toResources(instances) {
  const inlineIds = new Map();
  const merged = withSiteSettings(instances);
  const customRoles = new Set(merged.filter((i) => i.armType.toLowerCase() === ROLE_DEFINITION.toLowerCase()).map((i) => i.names.at(-1).toLowerCase()));
  const drafts = merged.flatMap((instance) => convert(instance, { inlineIds, customRoles }));
  const { external, addressesOf } = addressBook(drafts, inlineIds);

  const taken = new Map();
  const uniqueName = (draft) => {
    const base = safeName(draft.name);
    const key = `${draft.mode ?? ''}${draft.type}.${base}`;
    taken.set(key, (taken.get(key) ?? 0) + 1);
    return taken.get(key) === 1 ? base : `${base}_${taken.get(key)}`;
  };
  const names = new Map();
  const nameOf = (draft) => {
    if (!names.has(draft)) names.set(draft, uniqueName(draft));
    return names.get(draft);
  };
  const addressOf = (draft) => `${draft.mode === 'data' ? 'data.' : ''}${draft.type}.${nameOf(draft)}`;

  const finish = (draft) => {
    const split = splitter(addressesOf, addressOf, draft)(draft.attrs);
    return { type: draft.type, name: nameOf(draft), mode: draft.mode ?? 'managed', values: split.value, expressions: split.expr, unknown: split.unknown };
  };
  const resources = drafts.map(finish);
  return [...resources, ...[...external.values()].map(finish)];
}

