// レビューで見つかった読み違いの回帰テスト。入力はすべて手書きの中間形と手書きの ARM テンプレートで、実ツールの出力ではない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../facts.mjs';
import { arm } from '../iac/arm/index.mjs';
import { constant, reference, toPlan } from '../iac/intermediate.mjs';
import { unreadNsgs } from './network.mjs';

const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: '手書き' }));
const exposure = (facts, id) => facts.resources.find((r) => r.id === id).exposure;
const grants = (facts) => facts.relations.filter((r) => r.type === 'grant');

const SUBNET_ID = reference('azurerm_subnet.s.id');

/** 公開 IP の VM。NSG はサブネットに付ける。規則は引数で渡す */
const vmWith = (...rules) => [
  { type: 'azurerm_virtual_network', name: 'v', values: { name: 'v', resource_group_name: 'rg' } },
  { type: 'azurerm_subnet', name: 's', values: { name: 's', resource_group_name: 'rg', address_prefixes: ['10.0.1.0/24'] }, expressions: { virtual_network_name: reference('azurerm_virtual_network.v.name') } },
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

// ---------- NSG の段ごとの 3 状態 ----------

const OUTSIDE_ID = '/subscriptions/s/resourceGroups/net/providers/Microsoft.Network/networkSecurityGroups/outside';
const RULES = [{ ...OPEN_RULE }];
const SUBNET_ASSOCIATION = 'azurerm_subnet_network_security_group_association';

/** 関連付けを差し替えた VM */
const withAssociation = (expressions, values = {}, unknown = undefined, rest = [nsg({ security_rule: RULES })]) =>
  vmWith(...rest).map((r) => (r.type === SUBNET_ASSOCIATION ? { ...r, expressions, values, ...(unknown ? { unknown } : {}) } : r));

const accessOf = (facts) => facts.relations.filter((r) => r.type === 'internet-access');

test('手書き: 関連付けの NSG が plan の外の ID なら、NSG なしではなく unknown', () => {
  const facts = factsOf(withAssociation({ subnet_id: SUBNET_ID, network_security_group_id: reference('var.nsg') }, { network_security_group_id: OUTSIDE_ID }));
  assert.equal(exposure(facts, VM), 'unknown');
  assert.deepEqual(accessOf(facts), []);
});

test('手書き: 関連付けの NSG の ID が plan の NSG に解決すれば、その規則で決まる', () => {
  const id = '/subscriptions/s/resourceGroups/rg/providers/Microsoft.Network/networkSecurityGroups/g';
  const facts = factsOf(withAssociation({ subnet_id: SUBNET_ID, network_security_group_id: reference('var.nsg') }, { network_security_group_id: id }));
  assert.equal(exposure(facts, VM), 'public');
  assert.deepEqual(accessOf(facts)[0].detail.ports, [{ protocol: 'tcp', from: 22, to: 22 }]);
});

for (const [title, expressions, values, unknown] of [
  ['値が未確定で参照先が plan に無い', { subnet_id: SUBNET_ID, network_security_group_id: reference('data.x.y.id') }, {}, { network_security_group_id: true }],
  ['属性が無い（条件式で入口が読めなかった）', { subnet_id: SUBNET_ID }, {}, undefined],
]) {
  test(`手書き: 関連付けの NSG が ${title} なら unknown`, () => {
    assert.equal(exposure(factsOf(withAssociation(expressions, values, unknown)), VM), 'unknown');
  });
}

test('手書き: 関連付けのサブネットが ID の文字列で読めなければ unknown。名前が違えば別のサブネットの関連付け', () => {
  const nsgRef = { network_security_group_id: reference('azurerm_network_security_group.g.id') };
  const id = (name) => `/subscriptions/s/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/v/subnets/${name}`;
  assert.equal(exposure(factsOf(withAssociation({ subnet_id: reference('var.s'), ...nsgRef }, { subnet_id: id('s') })), VM), 'unknown');
  assert.equal(accessOf(factsOf(withAssociation({ subnet_id: reference('var.s'), ...nsgRef }, { subnet_id: id('other') })))[0].detail.ports[0].to, 65535);
});

test('手書き: 読めた段が閉じていれば、もう 1 段が読めなくても届かない', () => {
  const closedNic = { type: 'azurerm_network_interface_security_group_association', name: 'n', expressions: { network_interface_id: reference('azurerm_network_interface.n.id'), network_security_group_id: reference('azurerm_network_security_group.c.id') } };
  const closedNsg = { type: 'azurerm_network_security_group', name: 'c', values: { name: 'c', resource_group_name: 'rg', security_rule: [] } };
  assert.equal(exposure(factsOf([...withAssociation({ subnet_id: SUBNET_ID }), closedNic, closedNsg]), VM), 'private');
});

const dataNsg = (values) => ({ type: 'azurerm_network_security_group', name: 'o', mode: 'data', values: { name: 'o', resource_group_name: 'net', ...values } });
const dataNsgRef = { subnet_id: SUBNET_ID, network_security_group_id: reference('data.azurerm_network_security_group.o.id') };

test('手書き: データソースの NSG の規則を読む。規則が値に無ければ unknown', () => {
  const open = withAssociation(dataNsgRef, {}, undefined, [nsg(), dataNsg({ security_rule: [{ ...OPEN_RULE, protocol: '*', destination_port_range: '*' }] })]);
  assert.deepEqual(accessOf(factsOf(open))[0].detail.ports, [{ protocol: 'all', from: 0, to: 65535 }]);
  assert.equal(exposure(factsOf(withAssociation(dataNsgRef, {}, undefined, [nsg(), dataNsg({ security_rule: [] })])), VM), 'private');
  assert.equal(exposure(factsOf(withAssociation(dataNsgRef, {}, undefined, [nsg(), dataNsg({})])), VM), 'unknown');
});

/** 別の VNet のサブネットを、データソースで指す VM */
const inHubSubnet = (subnetValues) => [
  { type: 'azurerm_subnet', name: 'hub', mode: 'data', values: { name: 'hub', resource_group_name: 'net', ...subnetValues } },
  { type: 'azurerm_public_ip', name: 'p', values: { name: 'p', resource_group_name: 'rg' } },
  { type: 'azurerm_network_interface', name: 'n', values: { name: 'n', resource_group_name: 'rg' }, expressions: { ip_configuration: [{ subnet_id: reference('data.azurerm_subnet.hub.id'), public_ip_address_id: reference('azurerm_public_ip.p.id') }] } },
  { type: 'azurerm_linux_virtual_machine', name: 'm', values: { name: 'm', resource_group_name: 'rg' }, expressions: { network_interface_ids: reference('azurerm_network_interface.n.id') } },
];

test('手書き: 別の VNet のサブネットの NSG は属性で読む。plan の外の NSG か属性が無ければ unknown、空なら NSG なし', () => {
  assert.equal(exposure(factsOf(inHubSubnet({ network_security_group_id: OUTSIDE_ID })), VM), 'unknown');
  assert.equal(exposure(factsOf(inHubSubnet({})), VM), 'unknown');
  assert.equal(exposure(factsOf(inHubSubnet({ network_security_group_id: '' })), VM), 'public');
});

test('手書き: 本体の属性が読めないサブネットは、NSG も読めない', () => {
  const resources = vmWith().filter((r) => r.type !== SUBNET_ASSOCIATION).map((r) => (r.type === 'azurerm_subnet' ? { ...r, values: { name: 's', resource_group_name: 'rg' } } : r));
  assert.equal(exposure(factsOf(resources), VM), 'unknown');
});

test('手書き: どの NSG か読めない別のリソースの規則は、許可にも拒否にも数えず unknown', () => {
  const orphan = { type: 'azurerm_network_security_rule', name: 'r', values: { ...OPEN_RULE, access: 'Deny', resource_group_name: 'rg' }, unknown: { network_security_group_name: true } };
  assert.equal(exposure(factsOf(vmWith(nsg({ security_rule: RULES }), orphan)), VM), 'unknown');
});

test('手書き: 作られるか読めない規則と関連付けは、確定の扱いにしない', () => {
  const resource = (address, type, values, expressions = {}, conditional = false) => [address, { address, type, mode: 'managed', values, unknown: {}, expressions, ...(conditional ? { conditional } : {}) }];
  const nsgRow = resource('azurerm_network_security_group.g', 'azurerm_network_security_group', { name: 'g' });
  const denyRow = (conditional) => resource('azurerm_network_security_rule.d', 'azurerm_network_security_rule', { ...OPEN_RULE, access: 'Deny', priority: 50 }, { network_security_group_name: { resolved: ['azurerm_network_security_group.g'] } }, conditional);
  assert.deepEqual([...unreadNsgs(new Map([nsgRow, denyRow(true)]))], ['azurerm_network_security_group.g']);
  assert.deepEqual([...unreadNsgs(new Map([nsgRow, denyRow(false)]))], []);
});

// ---------- ID の文字列で書いたファイアウォールの規則 ----------

const SQL_ID = (group, name) => `/subscriptions/s/resourceGroups/${group}/providers/Microsoft.Sql/servers/${name}`;
const sqlServer = { type: 'azurerm_mssql_server', name: 'd', values: { name: 'd', resource_group_name: 'rg', public_network_access_enabled: true } };
const wideRule = (values, unknown) => ({ type: 'azurerm_mssql_firewall_rule', name: 'fw', values: { name: 'all', start_ip_address: '0.0.0.0', end_ip_address: '255.255.255.255', ...values }, expressions: { server_id: reference('var.server') }, ...(unknown ? { unknown } : {}) });
const SERVER = 'azurerm_mssql_server.d';

for (const [title, values, unknown, state] of [
  ['ID が解決すれば公開', { server_id: SQL_ID('rg', 'd') }, undefined, 'public'],
  ['名前だけ合ってリソースグループが違えば unknown', { server_id: SQL_ID('other', 'd') }, undefined, 'unknown'],
  ['値が未確定なら unknown', {}, { server_id: true }, 'unknown'],
  ['別のサーバーの ID なら関係しない', { server_id: SQL_ID('rg', 'other') }, undefined, 'private'],
]) {
  test(`手書き: ID の文字列の規則: ${title}`, () => {
    assert.equal(exposure(factsOf([sqlServer, wideRule(values, unknown)]), SERVER), state);
  });
}

test('手書き: 親の読めない規則でも、全開放でなければ関係しない', () => {
  assert.equal(exposure(factsOf([sqlServer, wideRule({ end_ip_address: '10.0.0.1' }, { server_id: true })]), SERVER), 'private');
});

test('手書き: 親の読めない Redis の規則は、絞られているかもしれないので unknown', () => {
  const redis = { type: 'azurerm_redis_cache', name: 'd', values: { name: 'd', resource_group_name: 'rg', public_network_access_enabled: true } };
  const redisRule = { type: 'azurerm_redis_firewall_rule', name: 'fw', values: { name: 'x', resource_group_name: 'rg', start_ip: '10.0.0.1', end_ip: '10.0.0.2' }, unknown: { redis_cache_name: true } };
  assert.equal(exposure(factsOf([redis, redisRule]), 'azurerm_redis_cache.d'), 'unknown');
});

// ---------- 低 ----------

test('手書き: NIC の public_ip_address_id が空文字なら、外部アドレスは無い', () => {
  const resources = vmWith(nsg({ security_rule: RULES })).map((r) => (r.type === 'azurerm_network_interface' ? { ...r, values: { ...r.values, ip_configuration: [{ public_ip_address_id: '' }] }, expressions: { ip_configuration: [{ subnet_id: SUBNET_ID }] } } : r));
  assert.equal(exposure(factsOf(resources), VM), 'private');
});

const roleAssignment = (values, unknown, expressions = {}) => ({ type: 'azurerm_role_assignment', name: 'a', values: { principal_id: 'p', role_definition_name: 'Contributor', ...values }, ...(unknown ? { unknown } : {}), expressions });
const SUBSCRIPTION = { scope: '/subscriptions/s' };

test('手書き: 条件付きの割り当ては、Contributor でも全操作と言わない（GCP の条件付きと同じ）', () => {
  const [plain] = grants(factsOf([roleAssignment(SUBSCRIPTION)]));
  assert.deepEqual(plain.detail.scope, { targets: 'all', actions: 'all' });
  for (const written of [roleAssignment({ ...SUBSCRIPTION, condition: '@Resource[x] == 1' }), roleAssignment(SUBSCRIPTION, { condition: true }, { condition: reference('var.c') })]) {
    const [grant] = grants(factsOf([written]));
    assert.deepEqual(grant.detail.scope, { targets: 'unknown', actions: 'unknown' });
    assert.equal(grant.detail.conditional, true);
    assert.equal(grant.detail.known, false);
  }
});

test('手書き: 書いていない condition が plan で未確定でも、条件付きにしない', () => {
  assert.deepEqual(grants(factsOf([roleAssignment(SUBSCRIPTION, { condition: true })]))[0].detail.scope, { targets: 'all', actions: 'all' });
});

test('手書き: ID の種類が読めなくても、割り当てが本体の ID を指していれば権限は消えない', () => {
  const app = { type: 'azurerm_linux_web_app', name: 'w', values: { name: 'w', resource_group_name: 'rg' }, unknown: { identity: true }, expressions: { identity: reference('var.identity') } };
  const [grant] = grants(factsOf([app, roleAssignment(SUBSCRIPTION, undefined, { principal_id: reference('azurerm_linux_web_app.w.identity[0].principal_id') })]));
  assert.equal(grant.from, 'azurerm_linux_web_app.w.identity');
});
