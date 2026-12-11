import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { toPlan } from '../../../model/extract/iac/intermediate.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';

const listed = readFileSync(new URL('../../fixtures/coverage/azure.txt', import.meta.url), 'utf8').trim().split('\n');
const iconFile = (icon) => new URL(`../../../viewer/public/icons/${icon}.svg`, import.meta.url);

const NOT_IN_PROVIDER = [
  'azurerm_app_service_mobile', 'azurerm_backup_vault', 'azurerm_blockchain_member', 'azurerm_cloud_service', 'azurerm_data_catalog', 'azurerm_devtest_lab',
  'azurerm_devtest_virtual_network', 'azurerm_group', 'azurerm_monitor', 'azurerm_sentinel_alert_rule', 'azurerm_sentinel_data_connector', 'azurerm_virtual_machine_appliance',
];

const PARTS_OUTSIDE_LIST = [
  'azurerm_network_interface_security_group_association', 'azurerm_network_interface_application_security_group_association', 'azurerm_network_interface_backend_address_pool_association',
  'azurerm_network_interface_application_gateway_backend_address_pool_association', 'azurerm_network_security_rule', 'azurerm_subnet_network_security_group_association',
  'azurerm_subnet_nat_gateway_association', 'azurerm_subnet_route_table_association', 'azurerm_app_service_virtual_network_swift_connection',
  'azurerm_application_load_balancer_subnet_association', 'azurerm_nat_gateway_public_ip_association', 'azurerm_nat_gateway_public_ip_prefix_association',
  'azurerm_lb_backend_address_pool', 'azurerm_traffic_manager_azure_endpoint', 'azurerm_storage_account_network_rules', 'azurerm_mssql_firewall_rule', 'azurerm_sql_firewall_rule',
  'azurerm_postgresql_flexible_server_firewall_rule', 'azurerm_postgresql_firewall_rule', 'azurerm_mysql_flexible_server_firewall_rule', 'azurerm_mysql_firewall_rule',
  'azurerm_mariadb_firewall_rule', 'azurerm_redis_firewall_rule', 'azurerm_synapse_firewall_rule', 'azurerm_cosmosdb_postgresql_firewall_rule', 'azurerm_mongo_cluster_firewall_rule',
];

const minimal = (type) => ({ type, name: 'x', values: { name: 'x' } });
const withIdentities = [
  { type: 'azurerm_linux_web_app', name: 'w', values: { name: 'w', identity: [{ type: 'SystemAssigned' }] } },
  { type: 'azurerm_role_assignment', name: 'a', values: { principal_id: 'p', role_definition_name: 'Reader', scope: '/subscriptions/s' } },
];
const facts = extractFacts(toPlan({ resources: [...[...listed, ...PARTS_OUTSIDE_LIST].map(minimal), ...withIdentities], generatedFrom: '手書き' }));
const nodes = deriveModel(facts).nodes.filter((n) => /^azure(?:rm|ad)_/.test(n.type));

test('一覧の全種類と一覧の外の部品が、実在しない種類を除きノードか部品になる', () => {
  assert.equal(listed.length, 263);
  assert.deepEqual(Object.keys(facts.meta.unsupported).toSorted(), NOT_IN_PROVIDER.toSorted());
});

test('infralens が作る主体も、ノードになる', () => {
  const types = new Set(nodes.map((n) => n.type));
  assert.ok(types.has('azurerm_system_assigned_identity'));
  assert.ok(types.has('azurerm_external_principal'));
  assert.ok(types.size > 190, `${types.size} 種類`);
});

test('ノードは種類の名前・分類・アイコンのファイルを持つ', () => {
  assert.deepEqual(nodes.filter((n) => !n.kind || !n.category || !n.icon).map((n) => n.type), []);
  assert.deepEqual(nodes.filter((n) => !existsSync(iconFile(n.icon))).map((n) => n.type), []);
});

test('アイコンは viewBox と同じ width / height を持つ', () => {
  const icons = [...new Set(nodes.map((n) => n.icon))];
  const unsized = icons.filter((icon) => {
    const head = readFileSync(iconFile(icon), 'utf8').match(/<svg[^>]*>/)[0];
    const [, width, height] = head.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    return !head.includes(`width="${width}"`) || !head.includes(`height="${height}"`);
  });
  assert.deepEqual(unsized, []);
});
