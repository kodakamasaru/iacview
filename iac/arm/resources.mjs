import { at, attributesOf, undecided } from './attributes.mjs';
import { Default, isOpen, Named, Open, Ref, Reference, SUBSCRIPTION } from './expressions.mjs';
import { BUILT_IN_ROLES } from './roles.mjs';
import { DEPLOYMENT_GROUP } from './template.mjs';
import { isContainer, rowOf, UNREAD_PREFIX } from '../../clouds/azure/extract/arm/arm-types.mjs';

const GROUP = 'Microsoft.Resources/resourceGroups';
const ROLE_DEFINITION = 'Microsoft.Authorization/roleDefinitions';
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const RESOURCE_ID = /\/providers\/([\w.]+)\/([^|]+)$/;
const SENSITIVE_ATTR = /password|passphrase|secret|private_key|(?<!public|shard|ssh|reuse)_key$|(?:^|_)token|connection_string|sas_|signature|credential|secure_value|secure_environment|sensitive_environment|protected_settings|custom_data|kube_config|base64|pfx|(?:^|_)certificate(?:$|_pem|_content)|script_content|magic_code|auth_code|trigger_url|custom_keys|trusted_ca|root_ca/;
const SENSITIVE_VALUE_TYPES = new Set(['azurerm_key_vault_secret', 'azurerm_api_management_named_value']);

const safeName = (text) => text.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'resource';
const lastName = ({ name, names }) => (isOpen(name) ? name : names.at(-1));
const EXPRESSION_PART = /(?:uniqueString|guid|parameters|variables|reference|resourceGroup|subscription|deployment|concat|toLower|if|unread)\(.*\)/;
const addressName = ({ names, armType }) => names.map((name) => name.replace(EXPRESSION_PART, '')).filter(Boolean).join('_') || armType.split('/').at(-1);
const groupRef = (scope) => new Ref(GROUP, [scope === '' ? DEPLOYMENT_GROUP : scope], 'subscription');
const selfRef = (instance) => new Ref(instance.armType, instance.names, instance.scope);
const isGroupScope = (scope) => scope !== 'subscription' && scope !== 'tenant';

function ancestor({ armType, names, scope }, up) {
  return new Ref(armType.split('/').slice(0, -up).join('/'), names.slice(0, -up), scope);
}

function refFromText(text, scope = '') {
  const id = String(text).match(RESOURCE_ID);
  const [namespace, ...parts] = id ? [id[1], ...id[2].split('/')] : String(text).split('/');
  if (!/^[A-Z][\w]*\.[\w.]+$/.test(namespace) || parts.length < 2 || parts.length % 2) return null;
  const types = parts.filter((_, i) => i % 2 === 0);
  return new Ref([namespace, ...types].join('/'), parts.filter((_, i) => i % 2 === 1), scope);
}

const isList = (value) => Array.isArray(value);
const isBlock = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !isOpen(value);

const DEFAULT_NODE_POOL_INDEX = 0;
const isAddedNodePool = (_, i) => i !== DEFAULT_NODE_POOL_INDEX;

const inlineChild = (prop, armType, { split = () => true, bodyKeepsList = false } = {}) => ({ prop, armType, split, bodyKeepsList });

const INLINE_CHILDREN = Object.freeze({
  'microsoft.network/virtualnetworks': [inlineChild('subnets', 'Microsoft.Network/virtualNetworks/subnets')],
  'microsoft.network/networksecuritygroups': [inlineChild('securityRules', 'Microsoft.Network/networkSecurityGroups/securityRules')],
  'microsoft.network/loadbalancers': [inlineChild('backendAddressPools', 'Microsoft.Network/loadBalancers/backendAddressPools')],
  'microsoft.network/trafficmanagerprofiles': [inlineChild('endpoints', 'Microsoft.Network/trafficManagerProfiles/azureEndpoints', { split: (e) => /azureEndpoints$/i.test(String(e.type)) })],
  'microsoft.containerservice/managedclusters': [inlineChild('agentPoolProfiles', 'Microsoft.ContainerService/managedClusters/agentPools', { split: isAddedNodePool, bodyKeepsList: true })],
});

function childOf(instance, armType, element) {
  const { name, properties, ...rest } = isOpen(element) ? { name: element, properties: element } : element;
  return { ...instance, armType, names: [...instance.names, isOpen(name) ? name.text : String(name)], name, target: undefined, identity: undefined, tags: undefined, sku: undefined, kind: undefined, zones: undefined, location: undefined, symbol: '', properties: properties ?? rest };
}

function splitChildren(instance, inlineIds) {
  if (isOpen(instance.properties)) {
    const rules = `${instance.armType}/firewallRules`;
    return { children: rowOf(rules) ? [childOf(instance, rules, instance.properties)] : [], body: instance };
  }
  const rows = INLINE_CHILDREN[instance.armType.toLowerCase()] ?? [];
  const children = rows.flatMap(({ prop, armType, split }) => {
    const list = instance.properties[prop];
    if (!isList(list)) return [];
    return list.flatMap((element, i) => {
      if (!split(element, i)) return [];
      const child = childOf(instance, armType, element);
      inlineIds.set(`${referenceKey(selfRef(instance))}|${prop}|${i}`, selfRef(child));
      return [child];
    });
  });
  const dropped = new Set(rows.filter(({ prop, bodyKeepsList }) => !bodyKeepsList && isList(instance.properties[prop])).map(({ prop }) => prop));
  const kept = Object.fromEntries(Object.entries(instance.properties).filter(([key]) => !dropped.has(key)));
  return { children, body: { ...instance, properties: kept } };
}

const association = (type, name, attrs) => ({ type, name, attrs });
const idOf = (value) => (isOpen(value) ? value : value?.id);
const nsgIdOf = (value) => undecided(idOf(value));

function subnetParts(instance) {
  const { networkSecurityGroup, natGateway, routeTable, ...properties } = instance.properties;
  const subnet_id = selfRef(instance);
  const name = addressName(instance);
  return {
    properties,
    parts: [
      ...(networkSecurityGroup ? [association('azurerm_subnet_network_security_group_association', name, { subnet_id, network_security_group_id: nsgIdOf(networkSecurityGroup) })] : []),
      ...(natGateway ? [association('azurerm_subnet_nat_gateway_association', name, { subnet_id, nat_gateway_id: idOf(natGateway) })] : []),
      ...(routeTable ? [association('azurerm_subnet_route_table_association', name, { subnet_id, route_table_id: idOf(routeTable) })] : []),
    ],
  };
}

const POOLS = [['loadBalancerBackendAddressPools', 'azurerm_network_interface_backend_address_pool_association'], ['applicationGatewayBackendAddressPools', 'azurerm_network_interface_application_gateway_backend_address_pool_association']];
const ASSOCIATED_KEYS = new Set([...POOLS.map(([prop]) => prop), 'applicationSecurityGroups']);

function nicParts(instance) {
  const { networkSecurityGroup, ipConfigurations, ...properties } = instance.properties;
  const network_interface_id = selfRef(instance);
  const name = addressName(instance);
  const configs = isList(ipConfigurations) ? ipConfigurations : [];
  const parts = configs.flatMap((config) => {
    const inner = at(config, 'properties');
    if (!isBlock(inner)) return [];
    const ip_configuration_name = config.name;
    const pools = POOLS.flatMap(([prop, type]) => (isList(inner[prop]) ? inner[prop] : []).map((pool, i) => association(type, `${name}_${i}`, { network_interface_id, ip_configuration_name, backend_address_pool_id: idOf(pool) })));
    const groups = (isList(inner.applicationSecurityGroups) ? inner.applicationSecurityGroups : []).map((group, i) => association('azurerm_network_interface_application_security_group_association', `${name}_${i}`, { network_interface_id, application_security_group_id: idOf(group) }));
    return [...pools, ...groups];
  });
  const stripped = configs.map((config) => {
    if (!isBlock(config.properties)) return config;
    return { ...config, properties: Object.fromEntries(Object.entries(config.properties).filter(([key, value]) => !ASSOCIATED_KEYS.has(key) || !isList(value))) };
  });
  return {
    properties: { ...properties, ipConfigurations: isList(ipConfigurations) ? stripped : ipConfigurations },
    parts: [...(networkSecurityGroup ? [association('azurerm_network_interface_security_group_association', name, { network_interface_id, network_security_group_id: nsgIdOf(networkSecurityGroup) })] : []), ...parts],
  };
}

function natParts(instance) {
  const { publicIpAddresses, publicIpPrefixes, ...properties } = instance.properties;
  const nat_gateway_id = selfRef(instance);
  const name = addressName(instance);
  const parts = [
    ...(isList(publicIpAddresses) ? publicIpAddresses : []).map((ip, i) => association('azurerm_nat_gateway_public_ip_association', `${name}_${i}`, { nat_gateway_id, public_ip_address_id: idOf(ip) })),
    ...(isList(publicIpPrefixes) ? publicIpPrefixes : []).map((prefix, i) => association('azurerm_nat_gateway_public_ip_prefix_association', `${name}_${i}`, { nat_gateway_id, public_ip_prefix_id: idOf(prefix) })),
  ];
  return { properties: { ...properties, ...(isOpen(publicIpAddresses) ? { publicIpAddresses } : {}), ...(isOpen(publicIpPrefixes) ? { publicIpPrefixes } : {}) }, parts };
}

const PARTS = Object.freeze({
  'microsoft.network/virtualnetworks/subnets': subnetParts,
  'microsoft.network/networkinterfaces': nicParts,
  'microsoft.network/natgateways': natParts,
});

export const TARGET_ATTRS = Object.freeze({ azurerm_role_assignment: 'scope', azurerm_policy_assignment: 'scope', azurerm_role_definition: 'scope', azurerm_monitor_diagnostic_setting: 'target_resource_id', azurerm_eventgrid_event_subscription: 'scope' });

function targetOf(instance) {
  const { target, level } = instance;
  if (target !== undefined) return isOpen(target) ? target : (refFromText(target, instance.scope) ?? target);
  if (level === 'subscription') return SUBSCRIPTION;
  return level === 'tenant' ? undefined : groupRef(level);
}

export function roleAttrs({ properties }, customRoles) {
  const id = at(properties, 'roleDefinitionId');
  const common = { principal_id: at(properties, 'principalId'), condition: at(properties, 'condition') };
  const text = id instanceof Ref ? id.names.at(-1) : isOpen(id) ? null : String(id);
  const guid = text?.match(GUID)?.[0].toLowerCase();
  const named = guid && !customRoles.has(guid) ? BUILT_IN_ROLES[guid] : undefined;
  if (named) return { ...common, role_definition_name: named };
  if (id instanceof Ref && !customRoles.has(String(text).toLowerCase())) return { ...common, role_definition_id: text };
  return { ...common, role_definition_id: id };
}

function identityAttrs(identity) {
  if (identity === undefined) return {};
  if (isOpen(identity)) return { identity };
  if (typeof identity.type === 'string' && identity.type.toLowerCase() === 'none') return {};
  const { type, ids } = identity;
  return { identity: [{ type, identity_ids: ids }] };
}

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

function parentCandidates(instance, row, { refsOfType }) {
  if (!row.parent || !isOpen(instance.name)) return [];
  const ref = ancestor(instance, row.up);
  const candidates = refsOfType(ref.type);
  return candidates.some((c) => referenceKey(c) === referenceKey(ref)) ? [] : candidates;
}

function parentAttrs(instance, row, candidates) {
  const { parent, up } = row;
  if (!parent) return {};
  const ref = ancestor(instance, up);
  if (candidates.length) return { [parent]: new Open(`parent(${ref.type})`.replaceAll('/', '|'), candidates) };
  return { [parent]: parent.endsWith('_name') ? new Named(ref.names.at(-1), ref) : ref };
}

function convert(instance, context) {
  const row = rowOf(instance.armType);
  if (isContainer(instance.armType)) return [];
  const name = addressName(instance);
  if (!row) return [{ type: `${UNREAD_PREFIX}${safeName(instance.armType).toLowerCase()}`, name, attrs: { name: lastName(instance) } }];
  const { children, body } = splitChildren(instance, context.inlineIds);
  const { properties, parts = [] } = (isBlock(body.properties) ? PARTS[instance.armType.toLowerCase()]?.(body) : null) ?? { properties: body.properties };
  const resolved = { ...body, properties };
  const type = typeof row.type === 'function' ? row.type(instance) : row.type;
  const targetAttr = TARGET_ATTRS[type];
  const candidates = parentCandidates(instance, row, context);
  const attrs = {
    ...commonAttrs(instance, row, type),
    ...parentAttrs(instance, row, candidates),
    ...(type === 'azurerm_role_assignment' ? {} : attributesOf(type, resolved)),
    ...(type === 'azurerm_role_assignment' ? roleAttrs(instance, context.customRoles) : {}),
    ...(targetAttr ? { [targetAttr]: targetOf(instance) } : {}),
  };
  const own = [{ type, name, attrs, id: selfRef(instance) }, ...parts].map((draft) => ({ ...draft, conditional: instance.conditional || candidates.length > 0 }));
  return [...own, ...children.flatMap((child) => convert(child, context))];
}

function withSiteSettings(instances) {
  const isConfig = (i) => i.armType.toLowerCase() === 'microsoft.web/sites/config';
  const configs = instances.filter(isConfig);
  if (!configs.length) return instances;
  return instances.filter((i) => !isConfig(i)).map((i) => {
    const own = configs.filter((c) => i.armType.toLowerCase() === 'microsoft.web/sites' && c.names[0] === i.names[0]);
    return own.reduce((site, config) => {
      const siteConfig = at(site.properties, 'siteConfig') ?? {};
      if (isOpen(siteConfig)) return site;
      const settings = siteSettings(config);
      return { ...site, properties: { ...site.properties, siteConfig: isOpen(settings) ? settings : { ...siteConfig, ...settings } } };
    }, i);
  });
}

const SITE_LISTS = Object.freeze({
  appsettings: ['appSettings', (name, value) => ({ name, value })],
  connectionstrings: ['connectionStrings', (name, value) => ({ name, type: at(value, 'type'), connectionString: at(value, 'value') })],
});

function siteSettings({ names, properties }) {
  const [key, item] = SITE_LISTS[names[1]?.toLowerCase()] ?? [];
  if (!key) return properties;
  return { [key]: isOpen(properties) ? properties : Object.entries(properties).map(([name, value]) => item(name, value)) };
}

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

  function externalOf(ref) {
    const row = rowOf(ref.type);
    if (!row) return null;
    const key = referenceKey(ref);
    if (!external.has(key)) {
      const type = typeof row.type === 'function' ? row.type({ properties: {} }) : row.type;
      external.set(key, { type, name: addressName({ names: ref.names, armType: ref.type }), mode: 'data', attrs: { ...attributesOf(type, { properties: new Open(`外部(${key})`) }), name: ref.names.at(-1) } });
    }
    return external.get(key);
  }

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

export function splitter(addressesOf, addressOf, self) {
  const references = (open) => {
    const targets = addressesOf(open).filter((d) => d !== self);
    return { references: targets.map((d) => `${addressOf(d)}.id`), ...(self.conditional || targets.some((d) => d.conditional) ? { inferred: true } : {}) };
  };
  const isSensitive = (attr) => SENSITIVE_ATTR.test(attr) || (attr === 'value' && SENSITIVE_VALUE_TYPES.has(self.type));

  function splitValue(value, attr, hidden = false) {
    if (value instanceof Named) return { value: value.value, expr: references(value), unknown: false };
    if (isOpen(value)) return { expr: references(value), unknown: true };
    if (value instanceof Default) return { value: value.value, unknown: false };
    if (Array.isArray(value)) {
      const items = value.map((item) => splitValue(item, attr, hidden));
      const sensitive = items.some((i) => i.sensitive) ? { sensitive: items.map((i) => i.sensitive ?? false) } : {};
      if (value.some(isBlock) && value.every((item) => isBlock(item) || isOpen(item))) return { value: items.map((i) => i.value ?? {}), expr: items.map((i) => i.expr), unknown: items.map((i) => i.unknown), ...sensitive };
      const refs = items.flatMap((i) => i.expr.references ?? []);
      return { value: items.map((i) => i.value ?? null), expr: refs.length ? { references: refs } : sensitive.sensitive ? {} : { constant_value: value }, unknown: items.map((i) => i.unknown), ...sensitive };
    }
    if (isBlock(value)) {
      const parts = Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, splitValue(v, k, hidden || isSensitive(k))]);
      const merged = (pick) => Object.fromEntries(parts.flatMap(([k, part]) => (pick(part) === undefined ? [] : [[k, pick(part)]])));
      const sensitive = merged((p) => p.sensitive || undefined);
      return { value: merged((p) => p.value), expr: merged((p) => p.expr), unknown: merged((p) => p.unknown || undefined), ...(Object.keys(sensitive).length ? { sensitive } : {}) };
    }
    if (hidden && value != null && typeof value !== 'boolean') return { value, expr: {}, unknown: false, sensitive: true };
    return { value, expr: { constant_value: value }, unknown: false };
  }
  return splitValue;
}

export function toResources(instances) {
  const inlineIds = new Map();
  const merged = withSiteSettings(instances);
  const customRoles = new Set(merged.filter((i) => i.armType.toLowerCase() === ROLE_DEFINITION.toLowerCase()).map((i) => i.names.at(-1).toLowerCase()));
  const byType = Map.groupBy(merged, (i) => i.armType.toLowerCase());
  const refsOfType = (armType) => (byType.get(armType.toLowerCase()) ?? []).map(selfRef);
  const drafts = merged.flatMap((instance) => convert(instance, { inlineIds, customRoles, refsOfType }));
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
    return { type: draft.type, name: nameOf(draft), mode: draft.mode ?? 'managed', values: split.value, expressions: split.expr, unknown: split.unknown, ...(split.sensitive ? { sensitive: split.sensitive } : {}), conditional: draft.conditional };
  };
  const resources = drafts.map(finish);
  return [...resources, ...[...external.values()].map(finish)];
}

