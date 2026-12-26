import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../iac/intermediate.mjs';
import { constant } from '../../../test/support/inputs/input.mjs';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';

const plan = JSON.parse(readFileSync(new URL('../../../test/fixtures/azure/plan.json', import.meta.url), 'utf8'));
const facts = extractFacts(plan);
const findings = evaluate(facts);
const model = deriveModel(facts, findings);

const SUBSCRIPTION = '00000000-0000-0000-0000-000000000000';
const resource = (id, f = facts) => f.resources.find((r) => r.id === id);
const relationsOf = (type, f = facts) => f.relations.filter((r) => r.type === type);
const pairs = (type, f = facts) => relationsOf(type, f).map((r) => `${r.from} -> ${r.to}`);

test('評価器を変えずに、同じ考え方の問題を指摘する', () => {
  assert.deepEqual(findings.map((x) => `${x.rule} ${x.target} ${x.message}`).sort(), [
    'broad-permission azurerm_linux_virtual_machine.public 無制限の権限（Contributor）',
    'broad-permission azurerm_linux_web_app.public 無制限の権限（Contributor）',
    'internet-reachable azurerm_kubernetes_cluster.main インターネットから到達（公開エンドポイント）',
    'internet-reachable azurerm_linux_virtual_machine.public インターネットから到達（tcp/22）',
    'internet-reachable azurerm_linux_web_app.public インターネットから到達（公開エンドポイント）',
    'internet-reachable azurerm_mssql_server.open インターネットから到達（公開ポリシー）',
    'internet-reachable azurerm_storage_account.public インターネットから到達（公開 ACL, 公開エンドポイント）',
  ]);
});

test('リソースグループはノードにも枠にもしない', () => {
  assert.equal(resource('azurerm_resource_group.main'), undefined);
  assert.equal(model.nodes.some((n) => n.type.startsWith('azurerm_resource_group')), false);
});

test('VM は NIC を経由してサブネットに置かれる', () => {
  assert.ok(pairs('in-subnet').includes('azurerm_linux_virtual_machine.public -> azurerm_subnet.web'));
  assert.ok(pairs('in-subnet').includes('azurerm_linux_virtual_machine.private -> azurerm_subnet.app'));
  assert.ok(pairs('in-network').includes('azurerm_subnet.web -> azurerm_virtual_network.main'));
});

test('Private Endpoint、Bastion、VNet 統合、AKS の置き場所を読む', () => {
  const placed = pairs('in-subnet');
  assert.ok(placed.includes('azurerm_private_endpoint.storage -> azurerm_subnet.app'));
  assert.ok(placed.includes('azurerm_bastion_host.main -> azurerm_subnet.bastion'));
  assert.ok(placed.includes('azurerm_linux_web_app.public -> azurerm_subnet.integration'));
  assert.ok(placed.includes('azurerm_kubernetes_cluster.main -> azurerm_subnet.aks'));
});

test('サブネットと NIC の NSG を in-firewall にする', () => {
  assert.ok(pairs('in-firewall').includes('azurerm_linux_virtual_machine.public -> azurerm_network_security_group.web'));
  assert.ok(pairs('in-firewall').includes('azurerm_linux_virtual_machine.private -> azurerm_network_security_group.app'));
});

test('インラインと別リソースの規則を firewall-allow にそろえ、拒否に覆われた許可は数えない', () => {
  assert.deepEqual(relationsOf('firewall-allow').map((r) => `${r.to} ${r.detail.cidr} ${r.detail.ports.protocol}/${r.detail.ports.from}`).sort(), [
    'azurerm_network_security_group.app 0.0.0.0/0 tcp/443',
    'azurerm_network_security_group.web 0.0.0.0/0 tcp/22',
  ]);
});

test('公開の状態を読む', () => {
  const exposure = Object.fromEntries(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure]));
  assert.deepEqual(exposure, {
    'azurerm_bastion_host.main': 'public',
    'azurerm_kubernetes_cluster.main': 'public',
    'azurerm_lb.public': 'public',
    'azurerm_linux_virtual_machine.private': 'private',
    'azurerm_linux_virtual_machine.public': 'public',
    'azurerm_linux_web_app.closed': 'private',
    'azurerm_linux_web_app.public': 'public',
    'azurerm_mssql_server.azure_only': 'private',
    'azurerm_mssql_server.open': 'public',
    'azurerm_private_endpoint.storage': 'private',
    'azurerm_storage_account.closed': 'private',
    'azurerm_storage_account.public': 'public',
    'azurerm_storage_account.ruled': 'private',
  });
});

test('システム割り当てとユーザー割り当ての ID を runs-as にする', () => {
  assert.equal(resource('azurerm_linux_virtual_machine.public.identity').role, 'identity');
  assert.ok(pairs('runs-as').includes('azurerm_linux_virtual_machine.public -> azurerm_linux_virtual_machine.public.identity'));
  assert.ok(pairs('runs-as').includes('azurerm_linux_virtual_machine.private -> azurerm_user_assigned_identity.worker'));
});

test('role_assignment の scope をリソースに解決して grant にする', () => {
  const grant = (from, to) => relationsOf('grant').find((r) => r.from === from && r.to === to)?.detail.scope;
  assert.deepEqual(grant('azurerm_linux_virtual_machine.public.identity', 'preset:Contributor'), { targets: 'all', actions: 'all' });
  assert.deepEqual(grant('azurerm_linux_web_app.public.identity', 'azurerm_storage_account.public'), { targets: 'listed', actions: 'all' });
  assert.deepEqual(grant('azurerm_user_assigned_identity.worker', 'azurerm_storage_account.closed'), { targets: 'listed', actions: 'unknown' });
  assert.deepEqual(grant('azurerm_external_principal.azurerm_role_assignment_external_reader', 'azurerm_lb.public'), { targets: 'pattern', actions: 'unknown' });
});

test('リージョンは location、継承も読み、サブスクリプションを持つ', () => {
  assert.equal(facts.meta.region, 'japaneast');
  assert.equal(resource('azurerm_subnet.web').region, 'japaneast');
  assert.equal(resource('azurerm_linux_virtual_machine.public').account, SUBSCRIPTION);
});

test('配線を読む', () => {
  const flows = relationsOf('flow').map((r) => `${r.from} -> ${r.to} ${r.detail.label}`);
  assert.ok(flows.includes('azurerm_lb.public -> azurerm_linux_virtual_machine.private バックエンド'));
  assert.ok(flows.includes('azurerm_private_endpoint.storage -> azurerm_storage_account.closed プライベート接続'));
  assert.ok(flows.includes('azurerm_linux_web_app.public -> azurerm_storage_account.public 参照'));
});

test('図: 枠の入れ子、アイコン、Azure の呼び方', () => {
  const { parents } = model.views.network;
  const vm = 'azurerm_linux_virtual_machine.public';
  assert.equal(model.nodes.find((n) => n.id === parents[parents[vm]]).id, 'azurerm_virtual_network.main');
  assert.equal(parents['azurerm_virtual_network.main'], 'region:japaneast');
  const shown = model.nodes.filter((n) => n.address);
  assert.deepEqual(shown.filter((n) => !n.icon || !existsSync(new URL(`../icons/${n.icon.slice('azure-'.length)}/${n.icon}.svg`, import.meta.url))).map((n) => n.id), []);
  assert.deepEqual(model.views.index.facets.map((x) => x.label).slice(2, 7), ['VNet・サブネット', 'リージョン', 'サブスクリプション', 'NSG', 'マネージド ID']);
  assert.ok(model.views.permission.edges.some((e) => e.source === 'azurerm_linux_virtual_machine.public.identity' && e.target === 'all:*' && e.kind === 'allow-broad'));
  assert.ok(model.views.network.edges.some((e) => e.source === 'internet' && e.target === vm && e.label === 'tcp/22'));
});

const manual = (resources, providers) => extractFacts(toPlan({ resources, generatedFrom: 'test', providers }));

const inRg = (values = {}) => ({ resource_group_name: 'rg', location: 'japaneast', ...values });
const subnet = { type: 'azurerm_subnet', name: 'a', values: { name: 'a', resource_group_name: 'rg', virtual_network_name: 'vnet', address_prefixes: ['10.0.1.0/24'] } };
const vnet = { type: 'azurerm_virtual_network', name: 'main', values: inRg({ name: 'vnet' }) };
const nic = (name, ip = true) => ({
  type: 'azurerm_network_interface',
  name,
  values: inRg({ name }),
  expressions: { ip_configuration: [{ subnet_id: reference('azurerm_subnet.a.id'), ...(ip ? { public_ip_address_id: reference('azurerm_public_ip.a.id') } : {}) }] },
});
const pip = { type: 'azurerm_public_ip', name: 'a', values: inRg({ name: 'pip' }) };
const vm = (name, nicName) => ({ type: 'azurerm_linux_virtual_machine', name, values: inRg({ name }), expressions: { network_interface_ids: reference(`azurerm_network_interface.${nicName}.id`) } });
const rule = (values) => ({ name: 'r', priority: 100, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', source_address_prefix: '*', destination_port_range: '22', ...values });
const nsg = (name, rules) => ({ type: 'azurerm_network_security_group', name, values: inRg({ name, security_rule: rules }) });
const subnetNsg = (name) => ({ type: 'azurerm_subnet_network_security_group_association', name, expressions: { subnet_id: reference('azurerm_subnet.a.id'), network_security_group_id: reference(`azurerm_network_security_group.${name}.id`) } });
const nicNsg = (name) => ({ type: 'azurerm_network_interface_security_group_association', name, expressions: { network_interface_id: reference('azurerm_network_interface.a.id'), network_security_group_id: reference(`azurerm_network_security_group.${name}.id`) } });
const base = [vnet, subnet, pip, nic('a'), vm('a', 'a')];
const VM = 'azurerm_linux_virtual_machine.a';

test('手書き: NSG が 1 つも無い VM は全ポートが届く', () => {
  const f = manual(base);
  assert.equal(resource(VM, f).exposure, 'public');
  assert.deepEqual(relationsOf('internet-access', f)[0].detail.ports, [{ protocol: 'all', from: 0, to: 65535 }]);
  assert.equal(evaluate(f)[0].message, 'インターネットから到達（全ポート）');
});

test('手書き: 外部アドレスの無い VM は NSG が開いていても届かない', () => {
  const f = manual([vnet, subnet, nic('a', false), vm('a', 'a'), nsg('open', [rule()]), subnetNsg('open')]);
  assert.equal(resource(VM, f).exposure, 'private');
});

test('手書き: サブネットと NIC の両方の NSG が開いているポートだけが届く', () => {
  const both = (nicRule) => manual([...base, nsg('sub', [rule(), rule({ name: 'web', priority: 110, destination_port_range: '443' })]), subnetNsg('sub'), nsg('nic', nicRule), nicNsg('nic')]);
  assert.deepEqual(relationsOf('internet-access', both([rule({ destination_port_range: '443' })]))[0].detail.ports, [{ protocol: 'tcp', from: 443, to: 443 }]);
  assert.equal(resource(VM, both([])).exposure, 'private');
  assert.equal(resource(VM, both([rule({ destination_port_range: '8080' })])).exposure, 'private');
});

test('手書き: Internet・*・0.0.0.0/0 は同じ事実になる', () => {
  const results = ['Internet', '*', '0.0.0.0/0', 'Any'].map((source) => relationsOf('firewall-allow', manual([...base, nsg('a', [rule({ source_address_prefix: source })]), subnetNsg('a')]))[0].from);
  assert.deepEqual([...new Set(results)], ['cidr:0.0.0.0/0']);
});

test('手書き: 別のスタックの NIC は読めず unknown になる', () => {
  const f = manual([{ type: 'azurerm_linux_virtual_machine', name: 'a', values: inRg({ name: 'a', network_interface_ids: ['/subscriptions/x/nic'] }) }]);
  assert.equal(resource(VM, f).exposure, 'unknown');
  assert.equal(evaluate(f)[0].severity, 'unevaluated');
});

test('手書き: サブネットを読めない VM は、NIC の NSG が開いていても unknown になる', () => {
  const external = { type: 'azurerm_network_interface', name: 'a', values: inRg({ name: 'a' }), expressions: { ip_configuration: [{ public_ip_address_id: reference('azurerm_public_ip.a.id') }] } };
  const f = manual([pip, external, vm('a', 'a'), nsg('nic', [rule()]), nicNsg('nic')]);
  assert.equal(resource(VM, f).exposure, 'unknown');
});

test('手書き: 範囲の書き方で解決先が決まる', () => {
  const identity = { type: 'azurerm_user_assigned_identity', name: 'a', values: inRg({ name: 'id' }) };
  const storage = { type: 'azurerm_storage_account', name: 'a', values: inRg({ name: 'sa' }) };
  const container = { type: 'azurerm_storage_container', name: 'a', values: { name: 'c' }, expressions: { storage_account_id: reference('azurerm_storage_account.a.id') } };
  const assign = (scopeExpr, values = {}) => [identity, storage, container, { type: 'azurerm_role_assignment', name: 'a', values: { role_definition_name: 'Contributor', ...values }, expressions: { principal_id: reference('azurerm_user_assigned_identity.a.principal_id'), ...scopeExpr } }];
  const grant = (resources) => relationsOf('grant', manual(resources))[0];
  assert.equal(grant(assign({ scope: reference('azurerm_storage_container.a.id') })).to, 'azurerm_storage_account.a');
  assert.equal(grant(assign({}, { scope: '/subscriptions/x/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa' })).to, 'azurerm_storage_account.a');
  assert.equal(grant(assign({}, { scope: '/subscriptions/x' })).to, 'preset:Contributor');
  assert.equal(grant(assign({}, { scope: '/providers/Microsoft.Management/managementGroups/m' })).detail.scope.targets, 'all');
  assert.deepEqual(grant(assign({})).detail.scope, { targets: 'unknown', actions: 'all' });
});

test('手書き: 独自ロールは操作の書き方で範囲が決まる', () => {
  const scopeOf = (actions) => {
    const definition = { type: 'azurerm_role_definition', name: 'a', values: { name: 'custom', permissions: [{ actions }] } };
    const assignment = { type: 'azurerm_role_assignment', name: 'a', values: { scope: '/subscriptions/x', principal_id: 'guid' }, expressions: { role_definition_id: reference('azurerm_role_definition.a.role_definition_resource_id') } };
    return relationsOf('grant', manual([definition, assignment]))[0].detail.scope.actions;
  };
  assert.equal(scopeOf(['*']), 'all');
  assert.equal(scopeOf(['Microsoft.Storage/*']), 'all');
  assert.equal(scopeOf(['Microsoft.Storage/storageAccounts/*']), 'pattern');
  assert.equal(scopeOf(['Microsoft.Storage/storageAccounts/read']), 'listed');
});

test('手書き: 組み込みロールの GUID でも Owner と分かる', () => {
  const assignment = { type: 'azurerm_role_assignment', name: 'a', values: { scope: '/subscriptions/x', principal_id: 'guid', role_definition_id: '/providers/Microsoft.Authorization/roleDefinitions/8e3af657-a8ff-443c-a75c-2fe8c4bcb635' } };
  assert.equal(relationsOf('grant', manual([assignment]))[0].to, 'preset:Owner');
});

test('手書き: PaaS の公開の読み方', () => {
  const exposureOf = (type, values, more = []) => resource(`${type}.a`, manual([{ type, name: 'a', values: inRg({ name: 'x', ...values }) }, ...more])).exposure;
  assert.equal(exposureOf('azurerm_key_vault', { public_network_access_enabled: true }), 'public');
  assert.equal(exposureOf('azurerm_key_vault', { public_network_access_enabled: true, network_acls: [{ default_action: 'Deny' }] }), 'private');
  assert.equal(exposureOf('azurerm_cosmosdb_account', { public_network_access_enabled: true, ip_range_filter: ['203.0.113.0/24'] }), 'private');
  assert.equal(exposureOf('azurerm_redis_cache', { public_network_access_enabled: true }), 'public');
  assert.equal(exposureOf('azurerm_redis_cache', { public_network_access_enabled: true, subnet_id: '/subnets/a' }), 'private');
  assert.equal(exposureOf('azurerm_container_group', { ip_address_type: 'Private' }), 'private');
  assert.equal(exposureOf('azurerm_container_group', { ip_address_type: 'Public' }), 'public');
  assert.equal(exposureOf('azurerm_kubernetes_cluster', { private_cluster_enabled: true }), 'private');
  assert.equal(exposureOf('azurerm_kubernetes_cluster', { api_server_access_profile: [{ authorized_ip_ranges: ['203.0.113.0/24'] }] }), 'private');
  assert.equal(exposureOf('azurerm_linux_web_app', { public_network_access_enabled: true, site_config: [{ ip_restriction_default_action: 'Deny', ip_restriction: [{ ip_address: '203.0.113.0/24' }] }] }), 'private');
  assert.equal(exposureOf('azurerm_servicebus_namespace', {}), undefined);
});

test('手書き: 名前の文字列で書かれた親も解決する', () => {
  const f = manual([{ ...subnet, expressions: { virtual_network_name: constant('vnet') } }, vnet]);
  assert.deepEqual(pairs('in-network', f), ['azurerm_subnet.a -> azurerm_virtual_network.main']);
});

test('手書き: "Japan East" は japaneast、global はリージョンなし', () => {
  const f = manual([{ type: 'azurerm_storage_account', name: 'a', values: { name: 'a', location: 'Japan East' } }, { type: 'azurerm_dns_zone', name: 'a', values: { name: 'z', location: 'global' } }]);
  assert.equal(resource('azurerm_storage_account.a', f).region, 'japaneast');
  assert.equal(resource('azurerm_dns_zone.a', f).region, undefined);
});

test('手書き: Azure AD の主体は既定のサブスクリプションの枠に入る', () => {
  const providers = { azurerm: { name: 'azurerm', expressions: { subscription_id: constant(SUBSCRIPTION) } }, azuread: { name: 'azuread' } };
  const f = manual([{ type: 'azuread_group', name: 'a', providerKey: 'azuread', values: { display_name: 'admins' } }], providers);
  assert.equal(resource('azuread_group.a', f).displayName, 'admins');
  assert.equal(resource('azuread_group.a', f).account, SUBSCRIPTION);
});

test('暗号化やキーコンテナー参照のブロックにあるユーザー割り当て ID も runs-as にする', () => {
  const node = (type, name, expressions = {}) => ({ type, name, values: {}, expressions });
  const facts = extractFacts(toPlan({
    generatedFrom: 'test',
    resources: [
      node('azurerm_user_assigned_identity', 'cmk'),
      node('azurerm_user_assigned_identity', 'kv'),
      node('azurerm_storage_account', 'data', { customer_managed_key: [{ user_assigned_identity_id: reference(['azurerm_user_assigned_identity.cmk.id', 'azurerm_user_assigned_identity.cmk']) }] }),
      node('azurerm_linux_web_app', 'app', { key_vault_reference_identity_id: reference(['azurerm_user_assigned_identity.kv.id', 'azurerm_user_assigned_identity.kv']) }),
    ],
  }));
  const runsAs = facts.relations.filter((r) => r.type === 'runs-as').map((r) => `${r.from} -> ${r.to}`);
  assert.ok(runsAs.includes('azurerm_storage_account.data -> azurerm_user_assigned_identity.cmk'), runsAs.join('\n'));
  assert.ok(runsAs.includes('azurerm_linux_web_app.app -> azurerm_user_assigned_identity.kv'), runsAs.join('\n'));
});

test('Site Recovery の複製は、元の VM から Recovery Services コンテナーへの線にする', () => {
  const node = (type, name, expressions = {}) => ({ type, name, values: {}, expressions });
  const facts = extractFacts(toPlan({
    generatedFrom: 'test',
    resources: [
      node('azurerm_recovery_services_vault', 'dr'),
      node('azurerm_linux_virtual_machine', 'app'),
      node('azurerm_site_recovery_replicated_vm', 'app', { source_vm_id: reference(['azurerm_linux_virtual_machine.app.id', 'azurerm_linux_virtual_machine.app']), recovery_vault_name: reference(['azurerm_recovery_services_vault.dr.name', 'azurerm_recovery_services_vault.dr']) }),
    ],
  }));
  const flows = facts.relations.filter((r) => r.type === 'flow').map((r) => `${r.from} -> ${r.to}: ${r.detail.label}`);
  assert.ok(flows.includes('azurerm_linux_virtual_machine.app -> azurerm_recovery_services_vault.dr: レプリケーション'), flows.join('\n'));
});
