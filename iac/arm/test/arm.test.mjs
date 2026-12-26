import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { readStack } from '../../load.mjs';
import { factsOfPath, readInput } from '../../../test/support/inputs/input.mjs';
import { ARM_SCHEMA, armFacts as template, armRead } from '../../../test/support/inputs/azure.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

const fixture = (name) => factsOfPath(`${FIXTURES}${name}`);

function resultOf(facts) {
  const nameOf = (id) => facts.resources.find((r) => r.id === id).displayName;
  return {
    findings: evaluate(facts).map((x) => `${x.severity} ${x.rule} ${nameOf(x.target)} ${x.message}`).sort(),
    exposure: facts.resources.filter((r) => r.exposure).map((r) => `${r.displayName} ${r.exposure}`).sort(),
  };
}

const terraformFacts = extractFacts(JSON.parse(readFileSync(new URL('../../../clouds/azure/test/fixtures/plan.json', import.meta.url), 'utf8')));
const terraformResult = resultOf(terraformFacts);

function structureOf(facts) {
  const nameOf = (id) => facts.resources.find((r) => r.id === id)?.displayName ?? id;
  const detail = ({ detail: d }) => d?.label ?? d?.cidr ?? '';
  return {
    resources: facts.resources.map((r) => `${r.type} ${r.displayName} ${r.region ?? ''}`).sort(),
    relations: facts.relations.map((r) => `${r.type} ${nameOf(r.from)} -> ${nameOf(r.to)} ${detail(r)} ${JSON.stringify(r.detail?.scope ?? r.detail?.ports ?? '')}`).sort(),
  };
}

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

test('AKS の先頭のプールは、本体の default_node_pool に残る', () => {
  assert.ok(!paas.resources.some((r) => r.displayName === 'system'));
  const pool = paas.configs['azurerm_kubernetes_cluster.private-aks'].config.find((c) => c.key === 'default_node_pool');
  assert.equal(pool.children.find((c) => c.key === 'name').value, 'system');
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
  const { plan } = readStack(`${FIXTURES}paas.json`);
  assert.ok(plan.configuration.root_module.resources.some((r) => r.address === 'data.azurerm_subnet.shared-vnet_shared'));
});

test('手書き: 秘密の値は伏せ、同じ値を別の属性に書いても残さない', () => {
  const { plan, sources } = armRead({ resources: [{ type: 'Microsoft.Sql/servers', name: 'db', tags: { note: 'literal-secret' }, properties: { administratorLoginPassword: 'literal-secret' } }] });
  const facts = extractFacts(plan, sources);
  assert.ok(!JSON.stringify(facts).includes('literal-secret'));
  assert.ok(!JSON.stringify(deriveModel(facts, evaluate(facts))).includes('literal-secret'));
});

const ARM_TYPES = Object.entries({
  'Microsoft.Network': ['virtualNetworks', 'virtualNetworks/subnets', 'virtualNetworks/virtualNetworkPeerings', 'natGateways', 'loadBalancers', 'loadBalancers/backendAddressPools', 'applicationGateways', 'bastionHosts', 'azureFirewalls', 'virtualNetworkGateways', 'connections', 'vpnGateways', 'p2svpnGateways', 'frontDoors', 'trafficManagerProfiles', 'trafficManagerProfiles/azureEndpoints', 'dnsZones', 'privateDnsZones', 'dnsResolvers', 'privateEndpoints', 'privateLinkServices', 'localNetworkGateways', 'expressRouteCircuits', 'expressRouteGateways', 'ExpressRoutePorts', 'virtualWans', 'virtualHubs', 'vpnSites', 'ddosProtectionPlans', 'networkManagers', 'networkWatchers', 'networkWatchers/flowLogs', 'publicIPAddresses', 'publicIPPrefixes', 'customIpPrefixes', 'ipGroups', 'routeTables', 'routeTables/routes', 'networkSecurityGroups', 'networkSecurityGroups/securityRules', 'applicationSecurityGroups', 'networkInterfaces', 'firewallPolicies', 'ApplicationGatewayWebApplicationFirewallPolicies', 'FrontDoorWebApplicationFirewallPolicies'],
  'Microsoft.ServiceNetworking': ['trafficControllers', 'trafficControllers/associations'],
  'Microsoft.Cdn': ['profiles', 'profiles/endpoints', 'profiles/afdEndpoints', 'profiles/afdEndpoints/routes', 'profiles/originGroups', 'profiles/originGroups/origins'],
  'Microsoft.ApiManagement': ['service', 'service/apis'],
  'Microsoft.Web': ['staticSites', 'serverfarms', 'sites', 'sites/networkConfig', 'hostingEnvironments', 'certificates'],
  'Microsoft.Compute': ['virtualMachines', 'virtualMachineScaleSets', 'hostGroups', 'hostGroups/hosts', 'availabilitySets', 'proximityPlacementGroups', 'capacityReservationGroups', 'disks', 'snapshots', 'images', 'galleries', 'galleries/images', 'diskEncryptionSets'],
  'Microsoft.ContainerService': ['managedClusters', 'managedClusters/agentPools', 'fleets'],
  'Microsoft.Kubernetes': ['connectedClusters'],
  'Microsoft.RedHatOpenShift': ['openShiftClusters'],
  'Microsoft.App': ['containerApps', 'managedEnvironments', 'jobs'],
  'Microsoft.ContainerInstance': ['containerGroups'],
  'Microsoft.Logic': ['workflows', 'integrationAccounts'],
  'Microsoft.Batch': ['batchAccounts', 'batchAccounts/pools'],
  'Microsoft.ServiceFabric': ['clusters'],
  'Microsoft.AppPlatform': ['Spring', 'Spring/apps'],
  'Microsoft.DesktopVirtualization': ['applicationGroups', 'hostPools', 'workspaces'],
  'Microsoft.AVS': ['privateClouds'],
  'Microsoft.Automation': ['automationAccounts'],
  'Microsoft.DevCenter': ['devcenters'],
  'Microsoft.DevTestLab': ['labs', 'labs/virtualMachines', 'labs/virtualNetworks'],
  'Microsoft.LoadTestService': ['loadTests'],
  'Microsoft.SqlVirtualMachine': ['sqlVirtualMachines'],
  'Microsoft.Sql': ['servers', 'servers/databases', 'servers/elasticPools', 'servers/firewallRules', 'managedInstances'],
  'Microsoft.DBforPostgreSQL': ['flexibleServers', 'flexibleServers/firewallRules', 'servers', 'servers/firewallRules', 'serverGroupsv2', 'serverGroupsv2/firewallRules'],
  'Microsoft.DBforMySQL': ['flexibleServers', 'flexibleServers/firewallRules', 'servers', 'servers/firewallRules'],
  'Microsoft.DBforMariaDB': ['servers', 'servers/firewallRules'],
  'Microsoft.Cache': ['redis', 'redis/firewallRules', 'redisEnterprise'],
  'Microsoft.DocumentDB': ['databaseAccounts', 'mongoClusters', 'mongoClusters/firewallRules'],
  'Microsoft.Storage': ['storageAccounts', 'storageAccounts/blobServices/containers', 'storageAccounts/fileServices/shares', 'storageAccounts/queueServices/queues', 'storageAccounts/tableServices/tables'],
  'Microsoft.DataLakeStore': ['accounts'],
  'Microsoft.NetApp': ['netAppAccounts', 'netAppAccounts/capacityPools/volumes'],
  'Microsoft.StorageSync': ['storageSyncServices'],
  'Microsoft.ElasticSan': ['elasticSans'],
  'Microsoft.Kusto': ['clusters'],
  'Microsoft.Synapse': ['workspaces', 'workspaces/bigDataPools', 'workspaces/sqlPools', 'workspaces/firewallRules'],
  'Microsoft.Databricks': ['workspaces'],
  'Microsoft.HDInsight': ['clusters'],
  'Microsoft.DataFactory': ['factories', 'factories/pipelines'],
  'Microsoft.DataShare': ['accounts'],
  'Microsoft.AnalysisServices': ['servers'],
  'Microsoft.PowerBIDedicated': ['capacities'],
  'Microsoft.Purview': ['accounts'],
  'Microsoft.StreamAnalytics': ['streamingjobs'],
  'Microsoft.DataMigration': ['services', 'services/projects'],
  'Microsoft.ConfidentialLedger': ['ledgers'],
  'Microsoft.ServiceBus': ['namespaces', 'namespaces/queues', 'namespaces/topics'],
  'Microsoft.EventHub': ['namespaces', 'namespaces/eventhubs', 'clusters'],
  'Microsoft.EventGrid': ['domains', 'namespaces', 'systemTopics', 'systemTopics/eventSubscriptions', 'topics', 'eventSubscriptions'],
  'Microsoft.NotificationHubs': ['namespaces', 'namespaces/notificationHubs'],
  'Microsoft.Relay': ['namespaces'],
  'Microsoft.SignalRService': ['signalR', 'webPubSub'],
  'Microsoft.Devices': ['IotHubs', 'provisioningServices'],
  'Microsoft.DeviceUpdate': ['accounts'],
  'Microsoft.IoTCentral': ['iotApps'],
  'Microsoft.DigitalTwins': ['digitalTwinsInstances'],
  'Microsoft.Communication': ['communicationServices', 'emailServices'],
  'Microsoft.ManagedIdentity': ['userAssignedIdentities'],
  'Microsoft.AzureActiveDirectory': ['b2cDirectories'],
  'Microsoft.AAD': ['domainServices'],
  'Microsoft.KeyVault': ['vaults', 'vaults/keys', 'vaults/secrets', 'managedHSMs'],
  'Microsoft.Attestation': ['attestationProviders'],
  'Microsoft.SecurityInsights': ['onboardingStates'],
  'Microsoft.RecoveryServices': ['vaults', 'vaults/replicationFabrics', 'vaults/replicationFabrics/replicationProtectionContainers/replicationProtectedItems'],
  'Microsoft.DataProtection': ['backupVaults'],
  'Microsoft.Authorization': ['roleAssignments', 'roleDefinitions', 'policyAssignments', 'policyDefinitions'],
  'Microsoft.Security': ['securityContacts', 'pricings'],
  'Microsoft.Resources': ['resourceGroups'],
  'Microsoft.Subscription': ['subscriptions'],
  'Microsoft.Management': ['managementGroups'],
  'Microsoft.MachineLearningServices': ['workspaces', 'workspaces/computes'],
  'Microsoft.CognitiveServices': ['accounts'],
  'Microsoft.Search': ['searchServices'],
  'Microsoft.BotService': ['botServices'],
  'Microsoft.HealthBot': ['healthBots'],
  'Microsoft.HealthcareApis': ['services'],
  'Microsoft.VideoIndexer': ['accounts'],
  'Microsoft.Media': ['mediaservices'],
  'Microsoft.Maps': ['accounts'],
  'Microsoft.Insights': ['components', 'workbooks', 'actionGroups', 'activityLogAlerts', 'autoscalesettings', 'diagnosticSettings', 'metricAlerts'],
  'Microsoft.OperationalInsights': ['workspaces'],
  'Microsoft.Monitor': ['accounts'],
  'Microsoft.Dashboard': ['grafana'],
  'Microsoft.AppConfiguration': ['configurationStores'],
  'Microsoft.Portal': ['dashboards'],
  'Microsoft.ContainerRegistry': ['registries'],
}).flatMap(([namespace, types]) => types.map((type) => `${namespace}/${type}`));

const VARIANTS = [
  ['Microsoft.Compute/virtualMachines', { properties: { osProfile: { linuxConfiguration: {} } } }],
  ['Microsoft.Compute/virtualMachines', { properties: { osProfile: { windowsConfiguration: {} } } }],
  ['Microsoft.Compute/virtualMachineScaleSets', { properties: { orchestrationMode: 'Flexible' } }],
  ['Microsoft.Compute/virtualMachineScaleSets', { properties: { virtualMachineProfile: { osProfile: { linuxConfiguration: {} } } } }],
  ['Microsoft.Compute/virtualMachineScaleSets', { properties: { virtualMachineProfile: { osProfile: { windowsConfiguration: {} } } } }],
  ['Microsoft.Web/sites', { kind: 'app,linux' }],
  ['Microsoft.Web/sites', { kind: 'functionapp,linux' }],
  ['Microsoft.Web/sites', { kind: 'functionapp' }],
  ['Microsoft.Web/sites', { kind: 'functionapp,workflowapp' }],
  ['Microsoft.Web/sites', { kind: 'functionapp,linux', properties: { functionAppConfig: {} } }],
  ['Microsoft.Web/hostingEnvironments', { kind: 'ASEV2' }],
  ['Microsoft.Cdn/profiles', { sku: { name: 'Standard_AzureFrontDoor' } }],
  ['Microsoft.Network/FrontDoorWebApplicationFirewallPolicies', { sku: { name: 'Premium_AzureFrontDoor' } }],
  ['Microsoft.Network/virtualHubs', { properties: { virtualWan: { id: 'w' } } }],
  ['Microsoft.DevTestLab/labs/virtualMachines', { properties: { osType: 'Windows' } }],
  ['Microsoft.MachineLearningServices/workspaces', { kind: 'Hub' }],
  ['Microsoft.MachineLearningServices/workspaces', { kind: 'Project' }],
  ['Microsoft.MachineLearningServices/workspaces/computes', { properties: { computeType: 'ComputeInstance' } }],
  ...['hbase', 'interactivehive', 'kafka', 'spark'].map((kind) => ['Microsoft.HDInsight/clusters', { properties: { clusterDefinition: { kind } } }]),
];

const { notInProvider, withoutArmType } = JSON.parse(readFileSync(new URL('../../../clouds/azure/test/coverage/azure-exclusions.json', import.meta.url), 'utf8'));

const nameFor = (type, i) => type.split('/').slice(2).map((_, k, all) => (k === all.length - 1 ? `r${i}` : 'p')).join('/');
const everyArmType = () => armRead({ resources: [...ARM_TYPES.map((type) => [type, {}]), ...VARIANTS].map(([type, fields], i) => ({ properties: {}, ...fields, type, name: nameFor(type, i) })) });

test('表の ARM の種類は、どれも未対応の件数に出ない', () => {
  const { plan, sources, ...scanned } = everyArmType();
  assert.deepEqual(extractFacts(plan, sources, scanned).meta.unsupported, {});
});

test('一覧の Azure の種類は、ARM に無い種類と実在しない種類を除き、ARM から作れる', () => {
  const produced = new Set(everyArmType().plan.planned_values.root_module.resources.map((r) => r.type));
  const listed = readFileSync(new URL('../../../clouds/azure/test/coverage/azure.txt', import.meta.url), 'utf8').trim().split('\n');
  const missing = listed.filter((type) => !produced.has(type) && !type.startsWith('azuread_'));
  assert.deepEqual(missing.toSorted(), [...Object.keys(withoutArmType), ...Object.keys(notInProvider)].toSorted());
});

const roleAssignment = (guid) => ({
  type: 'Microsoft.Authorization/roleAssignments',
  name: 'ra',
  properties: { roleDefinitionId: `[subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '${guid}')]`, principalId: "[reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', 'id')).principalId]" },
});

test('組み込みロールの GUID から名前を引く', () => {
  const roleOf = (guid) => template({ resources: [{ type: 'Microsoft.ManagedIdentity/userAssignedIdentities', name: 'id' }, roleAssignment(guid)] }).relations.find((r) => r.type === 'grant').detail.policy;
  assert.deepEqual(roleOf('8e3af657-a8ff-443c-a75c-2fe8c4bcb635'), { name: 'Owner', builtin: true });
  assert.deepEqual(roleOf('b24988ac-6180-42a0-ab88-20f7382dd24c'), { name: 'Contributor', builtin: true });
  assert.deepEqual(roleOf('acdd72a7-3385-48ef-bd42-f606fba81ae7'), { name: 'Reader', builtin: true });
});

const tagsOf = (tags) => {
  const facts = template({ parameters: { x: { type: 'string', defaultValue: 'p' } }, variables: { x: 'v' }, resources: [{ type: 'Microsoft.Storage/storageAccounts', name: 's', tags }] });
  return Object.fromEntries(facts.configs['azurerm_storage_account.s'].config.find((c) => c.key === 'tags').children.map((c) => [c.key, c.value]));
};

test('手書き: 確定する式を定数にする', () => {
  const cases = {
    concat: ["[concat('a', 'b')]", 'ab'],
    format: ["[format('{0}-{1}', 'a', 1)]", 'a-1'],
    if: ["[if(equals('A', 'a'), 'yes', 'no')]", 'yes'],
    parameters: ["[parameters('x')]", 'p'],
    variables: ["[variables('x')]", 'v'],
    toLower: ["[toLower('AB')]", 'ab'],
    length: ['[length(createArray(1, 2))]', '2'],
    createObject: ["[createObject('a', 1).a]", '1'],
    createArray: ["[createArray('a', 'b')[1]]", 'b'],
    escaped: ['[[literal]', '[literal]'],
    plain: ['plain', 'plain'],
    quote: ["['it''s']", "it's"],
  };
  const tags = tagsOf(Object.fromEntries(Object.entries(cases).map(([key, [text]]) => [key, text])));
  assert.deepEqual(tags, Object.fromEntries(Object.entries(cases).map(([key, [, value]]) => [key, value])));
});

test('手書き: 読めない式は値にしない', () => {
  assert.deepEqual(tagsOf({ unique: "[uniqueString('a')]", unknown: '[unknownFunction(1)]', keys: "[listKeys('x', '2023-01-01').keys[0].value]", broken: '[broken(]', known: 'k' }), { known: 'k' });
});

test('手書き: listKeys の値は読めないが、参照先への線は残る', () => {
  const facts = template({
    resources: [
      { type: 'Microsoft.Storage/storageAccounts', name: 'st', properties: {} },
      { type: 'Microsoft.Web/sites', name: 'w', properties: { siteConfig: { appSettings: [{ name: 'K', value: "[listKeys(resourceId('Microsoft.Storage/storageAccounts', 'st'), '2023-01-01').keys[0].value]" }] } } },
    ],
  });
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'azurerm_windows_web_app.w' && r.to === 'azurerm_storage_account.st'));
});

test('手書き: 式で組んだ ID も、参照した実体を指す', () => {
  const facts = template({
    resources: [
      { type: 'Microsoft.Network/virtualNetworks', name: 'a', properties: { subnets: [{ name: 'b', properties: { addressPrefix: '10.0.0.0/24' } }] } },
      { type: 'Microsoft.Network/networkInterfaces', name: 'n', properties: { ipConfigurations: [{ name: 'c', properties: { subnet: { id: "[concat(resourceId('Microsoft.Network/virtualNetworks', 'a'), '/subnets/b')]" } } }] } },
      { type: 'Microsoft.Compute/virtualMachines', name: 'vm', properties: { osProfile: { linuxConfiguration: {} }, networkProfile: { networkInterfaces: [{ id: "[resourceId('Microsoft.Network/networkInterfaces', 'n')]" }] } } },
    ],
  });
  assert.ok(facts.relations.some((r) => r.type === 'in-subnet' && r.from === 'azurerm_linux_virtual_machine.vm' && r.to === 'azurerm_subnet.a_b'));
});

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
  const { plan } = armRead({ resources: [{ ...VNET, name: 'v', properties: { copy: [{ name: 'subnets', count: 2, input: { name: "[concat('s', copyIndex('subnets'))]", properties: { addressPrefix: '10.0.0.0/24' } } }] } }] });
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
    resources: [{ type: 'Microsoft.Resources/deployments', name: 'n', properties: { template: { $schema: ARM_SCHEMA, resources: [{ ...VNET, name: "[variables('name')]" }] } } }],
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

const frontendOf = (name, doc) => {
  try {
    return readInput(doc, { name }).plan.generated_from;
  } catch {
    return undefined;
  }
};

test('判別: スコープごとのスキーマを ARM と読む', () => {
  for (const schema of ['deploymentTemplate', 'subscriptionDeploymentTemplate', 'managementGroupDeploymentTemplate', 'tenantDeploymentTemplate']) {
    assert.equal(frontendOf('t.json', { $schema: `https://schema.management.azure.com/schemas/2018-05-01/${schema}.json#`, resources: [] }), 'arm template');
  }
});

test('判別: ほかの入口と取り違えない', () => {
  assert.equal(frontendOf('plan.json', { format_version: '1.2', configuration: {} }), 'terraform show -json');
  assert.equal(frontendOf('t.json', { AWSTemplateFormatVersion: '2010-09-09', Resources: {} }), 'cloudformation');
  assert.equal(frontendOf('stack.json', { deployment: { resources: [] } }), 'pulumi stack export');
  assert.throws(() => readInput({ $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#', parameters: {} }, { name: 'params.json' }), /対応していない入力/);
});

test('.bicep は build の手順を示す', () => {
  assert.throws(() => readStack(`${FIXTURES}main.bicep`), /bicep build/);
});

test('CLI で model.json が出て、図が描ける', () => {
  const cli = fileURLToPath(new URL('../../../model/cli.mjs', import.meta.url));
  const model = JSON.parse(execFileSync(process.execPath, [cli, 'model', `${FIXTURES}main.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.ok(model.nodes.some((n) => n.type === 'azurerm_linux_virtual_machine'));
  assert.ok(model.views.network.edges.some((e) => e.source === 'internet' && e.label === 'tcp/22'));
});

test('図: VNet はリージョンの枠に入る', () => {
  const facts = fixture('main.json');
  const { parents } = deriveModel(facts, evaluate(facts)).views.network;
  assert.equal(parents['azurerm_virtual_network.demo-vnet'], 'region:japaneast');
});
