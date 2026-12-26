import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readStack } from '../../load.mjs';
import { factsOfPath } from '../../../test/support/inputs/input.mjs';
import { ARM_SCHEMA as SCHEMA, armFacts } from '../../../test/support/inputs/azure.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../test/fixtures/review/fix3-arm/${name}.json`, import.meta.url));
const factsOf = (name) => factsOfPath(fixture(name));
const template = (resources) => armFacts({ resources });
const exposures = (facts) => facts.resources.filter((r) => r.exposure).map((r) => r.exposure);
const relationsOf = (facts, type) => facts.relations.filter((r) => r.type === type);

const UNREAD_EXPOSURE = [
  'vm-address/vm-pip-if', 'vm-address/vm-pip-param', 'vm-address/vm-ipcfg-props-open', 'vm-address/x-ipcfg-elt-open', 'vm-address/vm-nic-props-open', 'vm-firewall/vm-nsg-props-open', 'vm-firewall/vm-nsg-rule-props-open', 'vm-firewall/vm-nsg-rule-open-elt',
  'containers/p-ca_cfg_open', 'containers/p-ca_ing_open', 'containers/p-ca_props_open', 'containers/p-aci_open', 'containers/p-aci_props_open', 'network/p-lb_frontend_if', 'network/p-lb_frontend_props_open', 'network/p-lb_props_open',
  'data/p-sql_props_open', 'data/p-sql_rule_props_open', 'network/p-vmss_pipcfg_if', 'network/p-vmss_nic_elem_open', 'data/p-st_props_open', 'web/p-web_props_open', 'containers/p-aks_props_open', 'data/p-kv_props_open',
  'data/p-pg_props_network_open', 'web/p-web_restrict_open', 'network/p-apim_vnet_open', 'data/p-cosmos_iprule_elt_open', 'containers/p-aks_ranges_open', 'web/p-web_siteconfig_open',
];

for (const name of UNREAD_EXPOSURE) {
  test(`手書き ${name}: オブジェクトの位置の未確定の式で、公開は unknown になる`, () => {
    assert.deepEqual(exposures(factsOf(name)), ['unknown']);
  });
}

test('実 Bicep: publicIPAddress の三項演算子で VM は unknown。補った既定の公開は resolved', () => {
  const facts = factsOf('bicep-a');
  assert.equal(facts.resources.find((r) => r.id === 'azurerm_linux_virtual_machine.vm').exposure, 'unknown');
  assert.equal(relationsOf(facts, 'internet-access').find((r) => r.to === 'azurerm_storage_account.stx').basis, 'resolved');
});

test('手書き: 公開と書かれた値は declared のまま', () => {
  const facts = template([{ type: 'Microsoft.Storage/storageAccounts', name: 'st', properties: { publicNetworkAccess: 'Enabled' } }]);
  assert.equal(relationsOf(facts, 'internet-access')[0].basis, 'declared');
});

test('手書き: 閉じていると書かれていれば、絞り込みが読めなくても閉じたまま', () => {
  const facts = template([{ type: 'Microsoft.Web/sites', name: 'w', properties: { publicNetworkAccess: 'Disabled', siteConfig: { ipSecurityRestrictionsDefaultAction: "[parameters('x')]" } } }]);
  assert.deepEqual(exposures(facts), ['private']);
});

test('手書き: 既定が拒否で読めない受信の制限があると unknown。別の属性の Open では変わらない', () => {
  const site = (ipSecurityRestrictions) => [{ type: 'Microsoft.Web/sites', name: 'w', properties: { siteConfig: { ipSecurityRestrictionsDefaultAction: 'Deny', ipSecurityRestrictions } } }];
  assert.deepEqual(exposures(template(site(["[parameters('x')]"]))), ['unknown']);
  assert.deepEqual(exposures(template(site([{ ipAddress: "[parameters('x')]", action: 'Allow' }]))), ['unknown']);
  assert.deepEqual(exposures(template(site([{ ipAddress: '10.0.0.0/8', action: 'Allow' }]))), ['private']);
});

test('手書き: 参照の VNet 統合は閉じ、読めない VNet 統合は全開放の規則があれば unknown', () => {
  const server = (id) => [
    { type: 'Microsoft.DBforPostgreSQL/flexibleServers', name: 'pg', properties: { network: { delegatedSubnetResourceId: id } } },
    { type: 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules', name: 'pg/all', properties: { startIpAddress: '0.0.0.0', endIpAddress: '255.255.255.255' } },
  ];
  assert.deepEqual(exposures(template(server("[resourceId('Microsoft.Network/virtualNetworks/subnets', 'v', 'db')]"))), ['private']);
  assert.deepEqual(exposures(template(server("[parameters('x')]"))), ['unknown']);
  assert.deepEqual(exposures(template(server("[if(parameters('x'), resourceId('Microsoft.Network/virtualNetworks/subnets', 'v', 'db'), null())]"))), ['unknown']);
});

test('手書き: 読めない値は既定にしない。コンテナグループの本体が読めなければ公開 IP の種類も読めない', () => {
  const facts = template([{ type: 'Microsoft.ContainerInstance/containerGroups', name: 'cg', properties: "[parameters('x')]" }]);
  assert.ok(!facts.configs['azurerm_container_group.cg'].config.some(({ key }) => key === 'ip_address_type'));
  assert.deepEqual(exposures(facts), ['unknown']);
  assert.deepEqual(facts.meta.unreadModules, ['本体の読めないリソース: cg']);
});

test('手書き: ipAddress を書かない ARM の container group は公開にならない。書けば公開になる', () => {
  const group = (properties) => template([{ type: 'Microsoft.ContainerInstance/containerGroups', name: 'cg', properties: { osType: 'Linux', containers: [], ...properties } }]);
  assert.deepEqual(exposures(group({})), ['private']);
  assert.deepEqual(exposures(group({ ipAddress: { type: 'Public', ports: [{ port: 80, protocol: 'TCP' }] } })), ['public']);
});

test('手書き: テンプレートの外の NIC は読めないので unknown', () => {
  const facts = template([{ type: 'Microsoft.Compute/virtualMachines', name: 'vm', properties: { osProfile: { linuxConfiguration: {} }, networkProfile: { networkInterfaces: [{ id: "[resourceId('other', 'Microsoft.Network/networkInterfaces', 'nic')]" }] } } }]);
  assert.deepEqual(exposures(facts), ['unknown']);
});

test('手書き: 件数の読めない copy の規則は、親を決められないので同じ種類の親すべての候補になり、推定の関係になる', () => {
  const facts = template([
    { type: 'Microsoft.Network/networkSecurityGroups', name: 'n', properties: {} },
    { type: 'Microsoft.Network/networkSecurityGroups/securityRules', name: "[format('{0}/ssh', parameters('nsgs')[copyIndex()])]", copy: { name: 'r', count: "[length(parameters('nsgs'))]" }, properties: { access: 'Allow', direction: 'Inbound', priority: 100, protocol: 'Tcp', sourceAddressPrefix: '*', destinationPortRange: '22' } },
  ]);
  assert.deepEqual(relationsOf(facts, 'firewall-allow').map((r) => [r.to, r.basis]), [['azurerm_network_security_group.n', 'inferred']]);
});

for (const name of ['identity/i-id_if', 'identity/i-id_param', 'identity/i-id_type_open', 'identity/i-ua_open']) {
  test(`手書き ${name}: 読めない ID は消さず、未確定のまま渡して未読に残す`, () => {
    assert.deepEqual(factsOf(name).meta.unreadModules, ['読めない ID: w']);
    const web = readStack(fixture(name)).plan.resource_changes.find((r) => r.address === 'azurerm_windows_web_app.w');
    assert.ok(web.change.after_unknown.identity);
  });
}

test('実 Bicep: identity の三項演算子も未読に残る', () => {
  assert.ok(factsOf('bicep-a').meta.unreadModules.includes('読めない ID: vm'));
});

test('手書き: 読めない主体の割り当ては、権限を消さず外部の主体に残す', () => {
  for (const name of ['role-assignments/i-ra_principal_open', 'role-assignments/i-ra_props_open']) {
    assert.equal(relationsOf(factsOf(name), 'grant').length, 1, name);
  }
});

test('手書き: 小文字の systemassigned も、大文字の場合と同じ ID になる', () => {
  assert.deepEqual(relationsOf(factsOf('identity/i-sys_lower'), 'runs-as').map((r) => r.to), relationsOf(factsOf('identity/i-sys'), 'runs-as').map((r) => r.to));
  assert.equal(relationsOf(factsOf('identity/i-sys_lower'), 'runs-as').length, 1);
});

test('手書き leak: sites/config/connectionstrings の値は、本体の connectionStrings と同じ connection_string で伏せる', () => {
  const facts = factsOf('leak');
  const { config } = facts.configs['azurerm_windows_web_app.w'];
  assert.ok(!JSON.stringify(facts).includes('S3CRETcfgconn'));
  assert.ok(!JSON.stringify(facts).includes('S3CRETconn'));
  assert.deepEqual(config.find(({ key }) => key === 'connection_string').children.map(({ value }) => value), ['(sensitive)', '(sensitive)', '(sensitive)']);
});

test('手書き: identity が null でも落ちない', () => {
  assert.deepEqual(exposures(factsOf('identity/x-identity-null')), ['public']);
});

test('手書き: OS の書かれていないスケールセットも公開を読む', () => {
  assert.deepEqual(exposures(factsOf('network/x-vmss-noos')), ['unknown']);
});

test('手書き: osDisk の osType で OS を読む', () => {
  const facts = template([{ type: 'Microsoft.Compute/virtualMachineScaleSets', name: 's', properties: { virtualMachineProfile: { storageProfile: { osDisk: { osType: 'Windows' } } } } }]);
  assert.equal(facts.resources[0].type, 'azurerm_windows_virtual_machine_scale_set');
});

test('手書き vm-nsg-rule-cond-open: 読めない条件の規則から作る関係は推定。作られるか分からない許可なので公開と断定しない', () => {
  const facts = factsOf('vm-firewall/vm-nsg-rule-cond-open');
  assert.deepEqual(relationsOf(facts, 'firewall-allow').map((r) => r.basis), ['inferred']);
  assert.deepEqual(exposures(facts), ['unknown']);
});

test('手書き vm-pip-cond-open: 読めない条件の公開 IP でも、公開は弱めない', () => {
  assert.deepEqual(exposures(factsOf('vm-address/vm-pip-cond-open')), ['public']);
});

test('手書き: 条件の読めないモジュールと親の中のリソースも、推定の関係になる', () => {
  const rule = { type: 'Microsoft.Network/networkSecurityGroups/securityRules', properties: { access: 'Allow', direction: 'Inbound', priority: 100, protocol: 'Tcp', sourceAddressPrefix: '*', destinationPortRange: '22' } };
  const inModule = template([
    { type: 'Microsoft.Network/networkSecurityGroups', name: 'n', properties: {} },
    { type: 'Microsoft.Resources/deployments', name: 'm', condition: "[parameters('x')]", properties: { mode: 'Incremental', template: { $schema: SCHEMA, resources: [{ ...rule, name: 'n/ssh' }] } } },
  ]);
  assert.deepEqual(relationsOf(inModule, 'firewall-allow').map((r) => r.basis), ['inferred']);
  const inParent = template([{ type: 'Microsoft.Network/networkSecurityGroups', name: 'n', condition: "[parameters('x')]", properties: {}, resources: [{ ...rule, type: 'securityRules', name: 'ssh' }] }]);
  assert.deepEqual(relationsOf(inParent, 'firewall-allow').map((r) => r.basis), ['inferred']);
});

test('手書き: 作られるか読めない拒否の規則があれば、閉じていると断定しない', () => {
  assert.deepEqual(exposures(factsOf('vm-firewall/vm-deny-cond-open')), ['unknown']);
});

test('手書き: ロールの割り当ての条件を読み、範囲を unknown にする', () => {
  const grants = factsOf('role-assignments/i-ra_cond').relations.filter((r) => r.type === 'grant');
  assert.ok(grants.length > 0);
  for (const g of grants) assert.deepEqual(g.detail.scope, { targets: 'unknown', actions: 'unknown' });
});
