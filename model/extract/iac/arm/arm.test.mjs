// model/fixtures/arm/ の main.json、modular/main.json、paas.json は bicep build の実際の出力（CLI 0.48.1）。
// 実 plan（model/fixtures/azure/plan.json）と同じ結果になることを固定する。実 Azure には接続していない。
// 実出力に現れない書き方を確かめるものは「手書き:」を付ける。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../../../evaluate/evaluate.mjs';
import { deriveModel } from '../../../derive/model.mjs';
import { extractFacts } from '../../facts.mjs';
import { SERVICE_NODES, PART_TYPES } from '../../azure/services.mjs';
import { FRONTENDS, readStack } from '../load.mjs';
import { arm } from './index.mjs';
import { evaluateText, isOpen, Ref } from './expressions.mjs';
import { DERIVED_TYPES } from './resources.mjs';
import { BUILT_IN_ROLES } from './roles.mjs';
import { ARM_ROWS, VARIANT_TYPES, WITHOUT_ARM_ROW } from '../../azure/arm-types.mjs';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const SCHEMA = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#';

const factsOf = ({ plan, sources, ...scanned }) => extractFacts(plan, sources, scanned);
const fixture = (name) => factsOf(readStack(`${FIXTURES}arm/${name}`));
const template = (doc) => factsOf(arm.read({ path: 'template.json', doc: { $schema: SCHEMA, ...doc } }));

/** style.test.mjs と同じ比較。アドレスは書き方で変わるので、実体の名前で比べる */
function resultOf(facts) {
  const nameOf = (id) => facts.resources.find((r) => r.id === id).displayName;
  return {
    findings: evaluate(facts).map((x) => `${x.severity} ${x.rule} ${nameOf(x.target)} ${x.message}`).sort(),
    exposure: facts.resources.filter((r) => r.exposure).map((r) => `${r.displayName} ${r.exposure}`).sort(),
  };
}

const terraformFacts = extractFacts(JSON.parse(readFileSync(`${FIXTURES}azure/plan.json`, 'utf8')));
const terraformResult = resultOf(terraformFacts);

/** 種類、名前、関係を実体の名前で並べる */
function structureOf(facts) {
  const nameOf = (id) => facts.resources.find((r) => r.id === id)?.displayName ?? id;
  const detail = ({ detail: d }) => d?.label ?? d?.cidr ?? '';
  return {
    resources: facts.resources.map((r) => `${r.type} ${r.displayName} ${r.region ?? ''}`).sort(),
    relations: facts.relations.map((r) => `${r.type} ${nameOf(r.from)} -> ${nameOf(r.to)} ${detail(r)} ${JSON.stringify(r.detail?.scope ?? r.detail?.ports ?? '')}`).sort(),
  };
}

// Bicep の build で storage.name は文字列になり、ARM に参照が残らない。dependsOn は配線の根拠にしない
const NAME_ONLY_FLOW = 'flow demo-web -> demopublicsa 参照 ""';

for (const [label, name] of [['Bicep', 'main.json'], ['module に分けた Bicep（languageVersion 2.0）', 'modular/main.json']]) {
  test(`${label}: Terraform の plan と同じ指摘と公開の状態になる`, () => {
    assert.deepEqual(resultOf(fixture(name)), terraformResult);
  });

  test(`${label}: 実体と関係も Terraform の plan と同じ`, () => {
    const actual = structureOf(fixture(name));
    const expected = structureOf(terraformFacts);
    assert.deepEqual(actual.resources, expected.resources);
    assert.deepEqual(actual.relations, expected.relations.filter((r) => r !== NAME_ONLY_FLOW));
  });
}

test('基準の構成で 7 件を指摘する', () => {
  assert.equal(terraformResult.findings.length, 7);
});

test('未対応と未読は無い', () => {
  assert.deepEqual(fixture('main.json').meta.unsupported, {});
  assert.deepEqual(fixture('modular/main.json').meta.unreadModules, []);
});

// ---------- PaaS と既定値 ----------

const paas = fixture('paas.json');
const exposureOf = (name, facts = paas) => facts.resources.find((r) => r.displayName === name && r.role !== 'identity')?.exposure;

for (const [name, state] of [
  ['open-kv', 'public'],
  ['closed-kv', 'private'],
  ['unknown-kv', 'unknown'],
  ['open-cosmos', 'public'],
  ['filtered-cosmos', 'private'],
  ['vnet-redis', 'private'],
  ['ruled-redis', 'private'],
  ['anonymousacr', 'public'],
  ['no-address-aci', 'private'],
  ['public-aci', 'public'],
  ['private-aks', 'private'],
  ['limited-aks', 'private'],
  ['internal-app', 'private'],
  ['vnet-postgres', 'private'],
  ['wide-mysql', 'public'],
  ['restricted-web', 'private'],
  ['paas-func', 'public'],
  ['paas-vmss', 'public'],
  ['paas-nat', 'private'],
]) {
  test(`公開の状態: ${name} は ${state}`, () => {
    assert.equal(exposureOf(name), state);
  });
}

test('kind と属性で Terraform の種類に分かれる', () => {
  const typeOf = (name) => paas.resources.find((r) => r.displayName === name).type;
  assert.equal(typeOf('restricted-web'), 'azurerm_windows_web_app');
  assert.equal(typeOf('paas-func'), 'azurerm_linux_function_app');
  assert.equal(typeOf('paas-vmss'), 'azurerm_linux_virtual_machine_scale_set');
});

test('AKS の 2 つ目以降のプールは、別のリソースにする', () => {
  assert.equal(paas.resources.find((r) => r.displayName === 'user').type, 'azurerm_kubernetes_cluster_node_pool');
});

test('表に無い種類は未読の件数に残す', () => {
  assert.deepEqual(paas.meta.unsupported, { arm_microsoft_compute_virtualmachinescalesets_extensions: 1 });
});

test('テンプレートのロールの操作を読む', () => {
  const grant = paas.relations.find((r) => r.type === 'grant' && r.to === 'azurerm_key_vault.open-kv');
  assert.deepEqual(grant.detail.scope, { targets: 'listed', actions: 'all' });
});

test('式の名前を、同じ式の ID で指せる。値は未確定のまま', () => {
  const storage = paas.resources.find((r) => r.type === 'azurerm_storage_account');
  assert.equal(storage.displayName, 'st');
  assert.ok(paas.relations.some((r) => r.type === 'flow' && r.to === storage.id && r.detail.label === 'ログ出力'));
});

test('テンプレートの外の実体は、データソースと同じ形で残す', () => {
  const { plan } = readStack(`${FIXTURES}arm/paas.json`);
  assert.ok(plan.configuration.root_module.resources.some((r) => r.address === 'data.azurerm_subnet.shared-vnet_shared'));
});

test('手書き: 秘密の値は伏せる', () => {
  const { plan } = arm.read({ path: 'x.json', doc: { $schema: SCHEMA, resources: [{ type: 'Microsoft.Sql/servers', name: 'db', properties: { administratorLoginPassword: 'literal-secret' } }] } });
  assert.ok(!JSON.stringify(plan).includes('literal-secret'));
});

// ---------- 種類の表 ----------

test('catalog の全種類が、ARM の行・分解・理由付きの除外のどれかに入る', () => {
  const named = new Set(ARM_ROWS.map(([, type]) => type).filter((type) => typeof type === 'string'));
  const covered = (type) => named.has(type) || VARIANT_TYPES.includes(type) || DERIVED_TYPES.includes(type) || type in WITHOUT_ARM_ROW || type.startsWith('azuread_');
  assert.deepEqual([...Object.keys(SERVICE_NODES), ...PART_TYPES].filter((type) => !covered(type)), []);
});

test('表の Terraform の種類はすべて catalog にある', () => {
  const catalog = new Set([...Object.keys(SERVICE_NODES), ...PART_TYPES]);
  const listed = [...ARM_ROWS.map(([, type]) => type).filter((type) => typeof type === 'string'), ...VARIANT_TYPES, ...DERIVED_TYPES, ...Object.keys(WITHOUT_ARM_ROW)];
  assert.deepEqual(listed.filter((type) => !catalog.has(type)), []);
});

test('組み込みロールの GUID から名前を引く', () => {
  assert.equal(BUILT_IN_ROLES['8e3af657-a8ff-443c-a75c-2fe8c4bcb635'], 'Owner');
  assert.equal(BUILT_IN_ROLES['b24988ac-6180-42a0-ab88-20f7382dd24c'], 'Contributor');
  assert.equal(BUILT_IN_ROLES['acdd72a7-3385-48ef-bd42-f606fba81ae7'], 'Reader');
});

// ---------- 式 ----------

const context = { scope: '', copies: {}, parameter: () => 'p', variable: () => 'v' };

test('手書き: 確定する式を定数にする', () => {
  const cases = [
    ["[concat('a', 'b')]", 'ab'],
    ["[format('{0}-{1}', 'a', 1)]", 'a-1'],
    ["[if(equals('A', 'a'), 'yes', 'no')]", 'yes'],
    ["[parameters('x')]", 'p'],
    ["[variables('x')]", 'v'],
    ["[toLower('AB')]", 'ab'],
    ["[length(createArray(1, 2))]", 2],
    ["[createObject('a', 1).a]", 1],
    ["[createArray('a', 'b')[1]]", 'b'],
    ["[[literal]", '[literal]'],
    ['plain', 'plain'],
    ["['it''s']", "it's"],
  ];
  for (const [text, value] of cases) assert.deepEqual(evaluateText(text, context), value, text);
});

test('手書き: 読めない式は未確定にして、参照を残す', () => {
  const id = evaluateText("[resourceId('Microsoft.Network/virtualNetworks', 'a')]", context);
  assert.ok(id instanceof Ref);
  assert.deepEqual(id.names, ['a']);
  assert.ok(isOpen(evaluateText("[uniqueString('a')]", context)));
  assert.ok(isOpen(evaluateText('[unknownFunction(1)]', context)));
  assert.ok(isOpen(evaluateText('[broken(]', context)));
  const joined = evaluateText("[concat(resourceId('Microsoft.Network/virtualNetworks', 'a'), '/subnets/b')]", context);
  assert.equal(joined.text, `${id.text}/subnets/b`);
  assert.equal(joined.refs.length, 1);
});

// ---------- 構造 ----------

const VNET = { type: 'Microsoft.Network/virtualNetworks', apiVersion: '2024-05-01', location: 'japaneast' };

test('手書き: resources の入れ子と a/b の名前は同じ実体になる', () => {
  const nested = template({ resources: [{ ...VNET, name: 'v', resources: [{ type: 'subnets', name: 's', properties: { addressPrefix: '10.0.0.0/24' } }] }] });
  const named = template({ resources: [{ ...VNET, name: 'v' }, { type: 'Microsoft.Network/virtualNetworks/subnets', name: 'v/s', properties: { addressPrefix: '10.0.0.0/24' } }] });
  assert.deepEqual(structureOf(nested), structureOf(named));
  assert.ok(nested.relations.some((r) => r.type === 'in-network' && r.from === 'azurerm_subnet.v_s'));
});

test('手書き: copy はインスタンスごとの実体にする', () => {
  const facts = template({ variables: { names: ['a', 'b', 'c'] }, resources: [{ ...VNET, name: "[concat('v-', variables('names')[copyIndex()])]", copy: { name: 'loop', count: "[length(variables('names'))]" } }] });
  assert.deepEqual(facts.resources.map((r) => r.displayName).sort(), ['v-a', 'v-b', 'v-c']);
});

test('手書き: properties の copy を配列にする', () => {
  const { plan } = arm.read({ path: 't.json', doc: { $schema: SCHEMA, resources: [{ ...VNET, name: 'v', properties: { copy: [{ name: 'subnets', count: 2, input: { name: "[concat('s', copyIndex('subnets'))]", properties: { addressPrefix: '10.0.0.0/24' } } }] } }] } });
  assert.deepEqual(plan.planned_values.root_module.resources.filter((r) => r.type === 'azurerm_subnet').map((r) => r.values.name), ['s0', 's1']);
});

test('手書き: 件数の読めない copy と、読めないネストと条件は記録する', () => {
  const facts = template({
    parameters: { n: { type: 'int' }, on: { type: 'bool' } },
    resources: [
      { ...VNET, name: 'a', copy: { name: 'loop', count: "[parameters('n')]" } },
      { ...VNET, name: 'b', condition: "[parameters('on')]" },
      { ...VNET, name: 'c', condition: false },
      { type: 'Microsoft.Resources/deployments', name: 'linked', properties: { templateLink: { uri: 'https://example.com/t.json' } } },
    ],
  });
  assert.equal(facts.meta.unreadModules.length, 3);
  assert.equal(facts.resources.some((r) => r.displayName === 'c'), false);
});

test('手書き: 既定のスコープ（outer）のネストは親の変数を読む', () => {
  const facts = template({
    variables: { name: 'outer-vnet' },
    resources: [{ type: 'Microsoft.Resources/deployments', name: 'n', properties: { template: { $schema: SCHEMA, resources: [{ ...VNET, name: "[variables('name')]" }] } } }],
  });
  assert.equal(facts.resources[0].displayName, 'outer-vnet');
});

test('手書き: パラメータの既定値は定数で、無ければリージョンは読めない', () => {
  const withDefault = template({ parameters: { location: { type: 'string', defaultValue: 'japaneast' } }, resources: [{ ...VNET, name: 'v', location: "[parameters('location')]" }] });
  const without = template({ parameters: { location: { type: 'string' } }, resources: [{ ...VNET, name: 'v', location: "[parameters('location')]" }] });
  const ofGroup = template({ resources: [{ ...VNET, name: 'v', location: '[resourceGroup().location]' }] });
  assert.equal(withDefault.resources[0].region, 'japaneast');
  assert.equal(without.resources[0].region, undefined);
  assert.equal(ofGroup.resources[0].region, undefined);
});

test('手書き: 読めない規則の NSG は問題なしにしない', () => {
  const vm = (name, nic) => ({ type: 'Microsoft.Compute/virtualMachines', name, properties: { osProfile: { linuxConfiguration: {} }, networkProfile: { networkInterfaces: [{ id: `[resourceId('Microsoft.Network/networkInterfaces', '${nic}')]` }] } } });
  const facts = template({
    parameters: { rules: { type: 'array' } },
    resources: [
      { type: 'Microsoft.Network/networkSecurityGroups', name: 'nsg', properties: { securityRules: "[parameters('rules')]" } },
      { type: 'Microsoft.Network/publicIPAddresses', name: 'ip' },
      {
        ...VNET,
        name: 'v',
        properties: { subnets: [{ name: 's', properties: { networkSecurityGroup: { id: "[resourceId('Microsoft.Network/networkSecurityGroups', 'nsg')]" } } }] },
      },
      {
        type: 'Microsoft.Network/networkInterfaces',
        name: 'nic',
        properties: { ipConfigurations: [{ name: 'c', properties: { subnet: { id: "[resourceId('Microsoft.Network/virtualNetworks/subnets', 'v', 's')]" }, publicIPAddress: { id: "[resourceId('Microsoft.Network/publicIPAddresses', 'ip')]" } } }] },
      },
      vm('vm', 'nic'),
    ],
  });
  assert.equal(exposureOf('vm', facts), 'unknown');
});

test('手書き: <本体>/providers/ の形の役割の割り当ては、本体を範囲にする', () => {
  const facts = template({
    resources: [
      { type: 'Microsoft.Storage/storageAccounts', name: 'sa', sku: { name: 'Standard_LRS' } },
      { type: 'Microsoft.ManagedIdentity/userAssignedIdentities', name: 'id' },
      {
        type: 'Microsoft.Storage/storageAccounts/providers/roleAssignments',
        name: "[concat('sa/Microsoft.Authorization/', guid('x'))]",
        properties: { roleDefinitionId: "[subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '8e3af657-a8ff-443c-a75c-2fe8c4bcb635')]", principalId: "[reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', 'id')).principalId]" },
      },
    ],
  });
  const grant = facts.relations.find((r) => r.type === 'grant');
  assert.equal(grant.to, 'azurerm_storage_account.sa');
  assert.deepEqual(grant.detail.scope, { targets: 'listed', actions: 'all' });
});

test('手書き: 親の子リソースの firewallRules も、ブロックの中の子も同じ', () => {
  const server = { type: 'Microsoft.Sql/servers', name: 'db' };
  const rule = { startIpAddress: '0.0.0.0', endIpAddress: '255.255.255.255' };
  const nested = template({ resources: [{ ...server, resources: [{ type: 'firewallRules', name: 'r', properties: rule }] }] });
  const flat = template({ resources: [server, { type: 'Microsoft.Sql/servers/firewallRules', name: 'db/r', properties: rule }] });
  assert.equal(exposureOf('db', nested), 'public');
  assert.deepEqual(resultOf(nested), resultOf(flat));
});

test('手書き: Web App の設定は子リソースでも同じ', () => {
  const site = { type: 'Microsoft.Web/sites', kind: 'app', name: 'w' };
  const restriction = { ipSecurityRestrictionsDefaultAction: 'Deny', ipSecurityRestrictions: [{ ipAddress: '10.0.0.0/8', action: 'Allow' }] };
  const inline = template({ resources: [{ ...site, properties: { siteConfig: restriction } }] });
  const child = template({ resources: [site, { type: 'Microsoft.Web/sites/config', name: 'w/web', properties: restriction }] });
  assert.equal(exposureOf('w', inline), 'private');
  assert.equal(exposureOf('w', child), 'private');
});

// ---------- 判別 ----------

const detected = (path, doc) => FRONTENDS.find((frontend) => frontend.detect({ path, text: JSON.stringify(doc ?? ''), doc }))?.id;

test('判別: スコープごとのスキーマを ARM と読む', () => {
  for (const schema of ['deploymentTemplate', 'subscriptionDeploymentTemplate', 'managementGroupDeploymentTemplate', 'tenantDeploymentTemplate']) {
    assert.equal(detected('t.json', { $schema: `https://schema.management.azure.com/schemas/2018-05-01/${schema}.json#`, resources: [] }), 'arm');
  }
});

test('判別: ほかの入口と取り違えない', () => {
  assert.equal(detected('plan.json', { format_version: '1.2', configuration: {} }), 'terraform');
  assert.equal(detected('t.json', { AWSTemplateFormatVersion: '2010-09-09', Resources: {} }) === 'arm', false);
  assert.equal(detected('stack.json', { deployment: { resources: [] } }) === 'arm', false);
  assert.equal(detected('params.json', { $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#', parameters: {} }) === 'arm', false);
});

test('.bicep は build の手順を示す', () => {
  assert.throws(() => readStack(`${FIXTURES}arm/main.bicep`), /bicep build/);
});

// ---------- CLI ----------

test('CLI で model.json が出て、図が描ける', () => {
  const cli = fileURLToPath(new URL('../../../cli.mjs', import.meta.url));
  const model = JSON.parse(execFileSync(process.execPath, [cli, 'model', `${FIXTURES}arm/main.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.ok(model.nodes.some((n) => n.type === 'azurerm_linux_virtual_machine'));
  assert.ok(model.views.network.edges.some((e) => e.source === 'internet' && e.label === 'tcp/22'));
});

test('図: VNet はリージョンの枠に入る', () => {
  const facts = fixture('main.json');
  const { parents } = deriveModel(facts, evaluate(facts)).views.network;
  assert.equal(parents['azurerm_virtual_network.demo-vnet'], 'region:japaneast');
});
