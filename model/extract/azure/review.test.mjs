// レビューで見つかった読み違いの回帰テスト。入力はすべて手書きの中間形と手書きの ARM テンプレートで、実ツールの出力ではない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../facts.mjs';
import { arm } from '../iac/arm/index.mjs';
import { constant, reference, toPlan } from '../iac/intermediate.mjs';

const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: '手書き' }));
const exposure = (facts, id) => facts.resources.find((r) => r.id === id).exposure;
const grants = (facts) => facts.relations.filter((r) => r.type === 'grant');

const SUBNET_ID = reference('azurerm_subnet.s.id');

/** 公開 IP の VM。NSG はサブネットに付ける。規則は引数で渡す */
const vmWith = (...rules) => [
  { type: 'azurerm_virtual_network', name: 'v', values: { name: 'v', resource_group_name: 'rg' } },
  { type: 'azurerm_subnet', name: 's', values: { name: 's', resource_group_name: 'rg' }, expressions: { virtual_network_name: reference('azurerm_virtual_network.v.name') } },
  { type: 'azurerm_public_ip', name: 'p', values: { name: 'p', resource_group_name: 'rg' } },
  { type: 'azurerm_network_interface', name: 'n', values: { name: 'n', resource_group_name: 'rg' }, expressions: { ip_configuration: [{ subnet_id: SUBNET_ID, public_ip_address_id: reference('azurerm_public_ip.p.id') }] } },
  { type: 'azurerm_linux_virtual_machine', name: 'm', values: { name: 'm', resource_group_name: 'rg' }, expressions: { network_interface_ids: reference('azurerm_network_interface.n.id') } },
  ...rules,
  { type: 'azurerm_subnet_network_security_group_association', name: 'a', expressions: { subnet_id: SUBNET_ID, network_security_group_id: reference('azurerm_network_security_group.g.id') } },
];

const OPEN_RULE = { name: 'r', access: 'Allow', direction: 'Inbound', priority: 100, protocol: 'Tcp', source_address_prefix: '*', destination_port_range: '22' };

const nsg = (values = {}, unknown = undefined) => ({ type: 'azurerm_network_security_group', name: 'g', values: { name: 'g', resource_group_name: 'rg', ...values }, ...(unknown ? { unknown } : {}) });

function separateRule(omit, extra = {}) {
  const values = { ...OPEN_RULE, ...extra, network_security_group_name: 'g', resource_group_name: 'rg' };
  delete values[omit];
  return { type: 'azurerm_network_security_rule', name: 'r', values, unknown: { [omit]: true }, expressions: { network_security_group_name: reference('azurerm_network_security_group.g.name') } };
}

const VM = 'azurerm_linux_virtual_machine.m';

for (const attr of ['source_address_prefix', 'destination_port_range', 'access', 'direction', 'priority', 'protocol']) {
  test(`手書き: 別のリソースの NSG の規則の ${attr} が未確定なら unknown`, () => {
    assert.equal(exposure(factsOf(vmWith(nsg(), separateRule(attr))), VM), 'unknown');
  });
}

test('手書き: NSG の中に書いた規則の未確定も unknown', () => {
  const { source_address_prefix: _, ...rule } = OPEN_RULE;
  assert.equal(exposure(factsOf(vmWith(nsg({ security_rule: [rule] }, { security_rule: [{ source_address_prefix: true }] }))), VM), 'unknown');
});

test('手書き: 送信の規則の未確定は受信に関係しない', () => {
  assert.equal(exposure(factsOf(vmWith(nsg(), separateRule('source_address_prefix', { direction: 'Outbound' }))), VM), 'private');
});

test('手書き: 値がすべて読める規則は、これまでどおり開く', () => {
  const rule = { type: 'azurerm_network_security_rule', name: 'r', values: { ...OPEN_RULE, network_security_group_name: 'g', resource_group_name: 'rg' } };
  assert.equal(exposure(factsOf(vmWith(nsg(), rule)), VM), 'public');
});

test('手書き: 外部アドレスが無い VM は、規則が読めなくても private', () => {
  const resources = vmWith(nsg(), separateRule('source_address_prefix')).map((r) => (r.type === 'azurerm_network_interface' ? { ...r, expressions: { ip_configuration: [{ subnet_id: SUBNET_ID }] } } : r));
  assert.equal(exposure(factsOf(resources), VM), 'private');
});

const server = (type, values = {}) => ({ type, name: 'd', values: { name: 'd', resource_group_name: 'rg', public_network_access_enabled: true, ...values } });
const rule = (type, values, unknown) => ({ type, name: 'fw', values: { name: 'x', ...values }, unknown, expressions: { server_id: reference(`${type.replace('_firewall_rule', '')}.d.id`) } });
const PG = 'azurerm_postgresql_flexible_server';
const PG_RULE = `${PG}_firewall_rule`;

for (const [title, values, unknown, state] of [
  ['両端が未確定', {}, { start_ip_address: true, end_ip_address: true }, 'unknown'],
  ['終わりだけ未確定', { start_ip_address: '0.0.0.0' }, { end_ip_address: true }, 'unknown'],
  ['始まりが狭い', { start_ip_address: '10.0.0.1' }, { end_ip_address: true }, 'private'],
  ['全開放', { start_ip_address: '0.0.0.0', end_ip_address: '255.255.255.255' }, {}, 'public'],
  ['Azure 内だけ', { start_ip_address: '0.0.0.0', end_ip_address: '0.0.0.0' }, {}, 'private'],
]) {
  test(`手書き: データベースのファイアウォール規則: ${title}は ${state}`, () => {
    assert.equal(exposure(factsOf([server(PG), rule(PG_RULE, values, unknown)]), `${PG}.d`), state);
  });
}

test('手書き: 全開放の規則があっても、公開の設定が読めなければ unknown', () => {
  const unknownAccess = { ...server(PG), values: { name: 'd', resource_group_name: 'rg' }, unknown: { public_network_access_enabled: true }, expressions: { public_network_access_enabled: reference('var.open') } };
  assert.equal(exposure(factsOf([unknownAccess, rule(PG_RULE, { start_ip_address: '0.0.0.0', end_ip_address: '255.255.255.255' }, {})]), `${PG}.d`), 'unknown');
});

test('手書き: Redis の規則の未確定も unknown', () => {
  const redis = server('azurerm_redis_cache');
  const fw = { type: 'azurerm_redis_firewall_rule', name: 'fw', values: { name: 'x', resource_group_name: 'rg', redis_cache_name: 'd' }, unknown: { start_ip: true, end_ip: true } };
  assert.equal(exposure(factsOf([redis, fw]), 'azurerm_redis_cache.d'), 'unknown');
});

test('手書き: 名前で親を書いた規則は、別のリソースグループのサーバーに付かない', () => {
  const mysql = 'azurerm_mysql_flexible_server';
  const fw = { type: `${mysql}_firewall_rule`, name: 'fw', values: { name: 'x', resource_group_name: 'other', server_name: 'd', start_ip_address: '0.0.0.0', end_ip_address: '255.255.255.255' } };
  assert.equal(exposure(factsOf([server(mysql), fw]), `${mysql}.d`), 'private');
});

const armDoc = (parameters, resources) => ({ $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#', contentVersion: '1.0.0.0', parameters, resources });
const armFacts = (doc) => {
  const { plan, sources, ...scanned } = arm.read({ path: 't.json', doc });
  return extractFacts(plan, sources, scanned);
};

function armVm(ruleProperties) {
  const id = (type, ...names) => ({ id: `[resourceId('${type}',${names.map((n) => `'${n}'`).join(',')})]` });
  const base = { apiVersion: '2023-05-01', location: 'japaneast' };
  return [
    { ...base, type: 'Microsoft.Network/networkSecurityGroups', name: 'g', properties: { securityRules: [{ name: 'r', properties: ruleProperties }] } },
    { ...base, type: 'Microsoft.Network/virtualNetworks', name: 'v', properties: { addressSpace: { addressPrefixes: ['10.0.0.0/16'] }, subnets: [{ name: 's', properties: { addressPrefix: '10.0.0.0/24', networkSecurityGroup: id('Microsoft.Network/networkSecurityGroups', 'g') } }] } },
    { ...base, type: 'Microsoft.Network/publicIPAddresses', name: 'p', properties: {} },
    { ...base, type: 'Microsoft.Network/networkInterfaces', name: 'n', properties: { ipConfigurations: [{ name: 'c', properties: { subnet: id('Microsoft.Network/virtualNetworks/subnets', 'v', 's'), publicIPAddress: id('Microsoft.Network/publicIPAddresses', 'p') } }] } },
    { ...base, type: 'Microsoft.Compute/virtualMachines', name: 'm', properties: { osProfile: { linuxConfiguration: {} }, networkProfile: { networkInterfaces: [id('Microsoft.Network/networkInterfaces', 'n')] } } },
  ];
}

const OPEN_PROPERTIES = { priority: 100, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', sourceAddressPrefix: '*', destinationAddressPrefix: '*', destinationPortRange: '22' };

for (const key of ['sourceAddressPrefix', 'destinationPortRange', 'access']) {
  test(`手書き: ARM の規則の ${key} が既定値なしのパラメータなら unknown`, () => {
    const facts = armFacts(armDoc({ x: { type: 'string' } }, armVm({ ...OPEN_PROPERTIES, [key]: "[parameters('x')]" })));
    assert.equal(exposure(facts, VM), 'unknown');
  });
}

test('手書き: ARM の規則の値が読めれば public', () => {
  assert.equal(exposure(armFacts(armDoc({}, armVm(OPEN_PROPERTIES))), VM), 'public');
});

test('手書き: ARM の NIC の ipConfigurations がパラメータなら unknown', () => {
  const resources = armVm(OPEN_PROPERTIES).map((r) => (r.name === 'n' ? { ...r, properties: { ipConfigurations: "[parameters('x')]" } } : r));
  const facts = armFacts(armDoc({ x: { type: 'array' } }, resources));
  assert.equal(exposure(facts, VM), 'unknown');
});

test('手書き: ARM の SQL のファイアウォール規則のパラメータも unknown', () => {
  const facts = armFacts(armDoc({ a: { type: 'string' } }, [
    { type: 'Microsoft.Sql/servers', apiVersion: '2023-05-01', name: 'd', location: 'x', properties: {} },
    { type: 'Microsoft.Sql/servers/firewallRules', apiVersion: '2023-05-01', name: 'd/fw', properties: { startIpAddress: "[parameters('a')]", endIpAddress: '255.255.255.255' } },
  ]));
  assert.equal(exposure(facts, 'azurerm_mssql_server.d'), 'unknown');
});

const PIP_ID = '/subscriptions/0/resourceGroups/rg/providers/Microsoft.Network/publicIPAddresses/p';
const lb = (config, expressions = {}, unknown = undefined) => ({ type: 'azurerm_lb', name: 'l', values: { name: 'l', frontend_ip_configuration: [config] }, expressions: { frontend_ip_configuration: [expressions] }, ...(unknown ? { unknown } : {}) });

test('手書き: LB の公開 IP が plan の外の ID なら unknown', () => {
  assert.equal(exposure(factsOf([lb({ public_ip_address_id: PIP_ID }, { public_ip_address_id: reference('var.pip') })]), 'azurerm_lb.l'), 'unknown');
});

test('手書き: LB の公開 IP の値が未確定で、参照先が plan に無ければ unknown', () => {
  assert.equal(exposure(factsOf([lb({}, { public_ip_address_id: reference('var.pip') }, { frontend_ip_configuration: [{ public_ip_address_id: true }] })]), 'azurerm_lb.l'), 'unknown');
});

test('手書き: LB の公開 IP の ID が plan の公開 IP と一致すれば public', () => {
  const ip = { type: 'azurerm_public_ip', name: 'p', values: { name: 'p', id: PIP_ID.toLowerCase() } };
  assert.equal(exposure(factsOf([ip, lb({ public_ip_address_id: PIP_ID }, { public_ip_address_id: constant(PIP_ID) })]), 'azurerm_lb.l'), 'public');
});

test('手書き: 公開 IP を書かない内部 LB は、computed の prefix が未確定でも private', () => {
  assert.equal(exposure(factsOf([lb({ subnet_id: 'x' }, { subnet_id: constant('x') }, { frontend_ip_configuration: [{ public_ip_prefix_id: true }] })]), 'azurerm_lb.l'), 'private');
});

test('手書き: Application Gateway と Firewall でも、plan の外の ID は unknown', () => {
  const gateway = { type: 'azurerm_application_gateway', name: 'a', values: { name: 'a', frontend_ip_configuration: [{ public_ip_address_id: PIP_ID }] } };
  const firewall = { type: 'azurerm_firewall', name: 'f', values: { name: 'f', ip_configuration: [{ public_ip_address_id: PIP_ID }] } };
  const facts = factsOf([gateway, firewall]);
  assert.equal(exposure(facts, 'azurerm_application_gateway.a'), 'unknown');
  assert.equal(exposure(facts, 'azurerm_firewall.f'), 'unknown');
});

const ACCOUNT_ID = (group, type, name) => `/subscriptions/0/resourceGroups/${group}/providers/${type}/${name}`;
const identity = { type: 'azurerm_user_assigned_identity', name: 'i', values: { name: 'i', resource_group_name: 'rgA' } };
const assignment = (scope) => ({ type: 'azurerm_role_assignment', name: 'ra', values: { role_definition_name: 'Owner', scope }, expressions: { principal_id: reference('azurerm_user_assigned_identity.i.principal_id') } });
const vault = (values = {}) => ({ type: 'azurerm_key_vault', name: 'kv', values: { name: 'foo', resource_group_name: 'rgA', ...values } });
const account = { type: 'azurerm_storage_account', name: 'sa', values: { name: 'foo', resource_group_name: 'rgA' } };

test('手書き: 別のリソースグループの同名のリソースへの権限は、plan の中のリソースに付かない', () => {
  const [grant, ...rest] = grants(factsOf([identity, vault(), assignment(ACCOUNT_ID('rgB', 'Microsoft.KeyVault/vaults', 'foo'))]));
  assert.deepEqual(rest, []);
  assert.equal(grant.to, 'preset:Owner');
  assert.equal(grant.detail.scope.targets, 'unknown');
});

test('手書き: 同じリソースグループでも、別の種類の同名のリソースには付かない', () => {
  const [grant, ...rest] = grants(factsOf([identity, vault(), account, assignment(ACCOUNT_ID('rgA', 'Microsoft.Storage/storageAccounts', 'foo'))]));
  assert.deepEqual(rest, []);
  assert.equal(grant.to, 'azurerm_storage_account.sa');
  assert.equal(grant.basis, 'resolved');
});

test('手書き: 種類が 1 つに決まらない ID は、名前と所属が一致すれば推定にする', () => {
  const site = { type: 'azurerm_linux_web_app', name: 'w', values: { name: 'foo', resource_group_name: 'rgA' } };
  const [grant] = grants(factsOf([identity, site, assignment(ACCOUNT_ID('rgA', 'Microsoft.Web/sites', 'foo'))]));
  assert.equal(grant.to, 'azurerm_linux_web_app.w');
  assert.equal(grant.basis, 'inferred');
  assert.equal(grant.rule, 'name-without-owner');
});

test('手書き: ID の完全一致は、大文字と小文字によらず確定', () => {
  const id = ACCOUNT_ID('rgA', 'Microsoft.KeyVault/vaults', 'foo');
  const [grant] = grants(factsOf([identity, vault({ id: id.toLowerCase(), name: 'other' }), assignment(id)]));
  assert.equal(grant.to, 'azurerm_key_vault.kv');
  assert.equal(grant.basis, 'resolved');
});

test('手書き: ネットワークの規則が未確定なら、開いているとは言わない', () => {
  const exposureOf = (type, values, unknown, expressions) => {
    const plan = toPlan({ resources: [{ type, name: 'x', values: { name: 'x', ...values }, unknown, expressions }], generatedFrom: 'test' });
    return extractFacts(plan).resources.find((r) => r.type === type).exposure;
  };
  const written = (attr) => ({ [attr]: reference('var.x') });
  assert.equal(exposureOf('azurerm_cosmosdb_account', {}, {}), 'public');
  assert.equal(exposureOf('azurerm_cosmosdb_account', {}, { ip_range_filter: true }), 'public', '書かれていない属性は既定のまま');
  assert.equal(exposureOf('azurerm_cosmosdb_account', {}, { ip_range_filter: true }, written('ip_range_filter')), 'unknown');
  assert.equal(exposureOf('azurerm_storage_account', { network_rules: [{}] }, { network_rules: [{ default_action: true }] }, written('network_rules')), 'unknown');
});
