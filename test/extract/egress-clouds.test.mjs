import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../../model/extract/facts.mjs';
import { deriveModel } from '../../model/derive/model.mjs';
import { reference, toPlan } from '../../model/extract/iac/intermediate.mjs';

const fixture = (cloud) => JSON.parse(readFileSync(new URL(`../fixtures/${cloud}/plan.json`, import.meta.url), 'utf8'));

function withResource(plan, resource, expressions) {
  plan.planned_values.root_module.resources.push({ mode: 'managed', provider_name: resource.provider, name: resource.address.split('.').at(-1), ...resource });
  plan.configuration.root_module.resources.push({ mode: 'managed', type: resource.type, name: resource.address.split('.').at(-1), address: resource.address, expressions });
  return plan;
}

const refs = (...r) => ({ references: r });
const outbound = (model, id) => model.nodes.find((n) => n.id === id)?.settings.filter((s) => s.label === 'アウトバウンド').map((s) => s.value) ?? [];

function gcpDenyAll(extra = {}) {
  return withResource(fixture('gcp'), { address: 'google_compute_firewall.deny_out', type: 'google_compute_firewall', provider: 'google', values: { name: 'deny-out', direction: 'EGRESS', priority: 1000, deny: [{ protocol: 'all', ports: [] }], allow: [], destination_ranges: ['0.0.0.0/0'], ...extra } }, { network: refs('google_compute_network.main.id', 'google_compute_network.main') });
}

test('GCP の送信の拒否を読み、設定欄に出す', () => {
  const facts = extractFacts(gcpDenyAll());
  const rules = facts.relations.filter((r) => r.type === 'firewall-egress');
  assert.ok(rules.length > 0);
  assert.ok(rules.every((r) => r.detail.access === 'deny' && r.detail.wide));
  assert.deepEqual(outbound(deriveModel(facts), rules[0].from), ['拒否 すべての宛先 全ポート']);
});

test('GCP の無効にした送信のルールは読まない', () => {
  assert.equal(extractFacts(gcpDenyAll({ disabled: true })).relations.filter((r) => r.type === 'firewall-egress').length, 0);
});

test('GCP の送信ルールは、受信の線を増やさない', () => {
  const before = extractFacts(fixture('gcp')).relations.filter((r) => r.type === 'firewall-allow').length;
  assert.equal(extractFacts(gcpDenyAll()).relations.filter((r) => r.type === 'firewall-allow').length, before);
});

function azureOutbound(values) {
  return withResource(fixture('azure'), { address: 'azurerm_network_security_rule.out', type: 'azurerm_network_security_rule', provider: 'azurerm', values: { name: 'out', direction: 'Outbound', protocol: 'Tcp', priority: 200, source_address_prefix: '*', source_port_range: '*', network_security_group_name: 'web-nsg', ...values } }, { network_security_group_name: refs('azurerm_network_security_group.web.name', 'azurerm_network_security_group.web') });
}

test('Azure の送信の規則を読み、拒否と宛先を残す', () => {
  const facts = extractFacts(azureOutbound({ access: 'Deny', destination_address_prefix: '*', destination_port_range: '*' }));
  const rules = facts.relations.filter((r) => r.type === 'firewall-egress' && r.detail.rule.includes('.out'));
  assert.equal(rules.length, 1);
  assert.deepEqual([rules[0].from, rules[0].detail.access, rules[0].detail.wide, rules[0].detail.cidr], ['azurerm_network_security_group.web', 'deny', true, '0.0.0.0/0']);
});

test('Azure の宛先が一部の拒否は、全宛先の拒否にしない', () => {
  const facts = extractFacts(azureOutbound({ access: 'Deny', destination_address_prefix: '10.0.0.0/8', destination_port_range: '443' }));
  assert.equal(facts.relations.find((r) => r.detail.rule?.includes?.('.out') && r.type === 'firewall-egress').detail.wide, false);
});

test('Azure の送信の規則は、受信の許可に混ざらない', () => {
  const before = extractFacts(fixture('azure')).relations.filter((r) => r.type === 'firewall-allow').length;
  const facts = extractFacts(azureOutbound({ access: 'Allow', destination_address_prefix: '*', destination_port_range: '443' }));
  assert.equal(facts.relations.filter((r) => r.type === 'firewall-allow').length, before);
});

const resources = (plan, type) => plan.planned_values.root_module.resources.filter((r) => r.type === type);
const egressPaths = (plan, unread) => extractFacts(plan).relations.filter((r) => r.type === 'egress-blocked' && Boolean(r.detail.unread) === unread).map((r) => [r.from, r.to]);
const pathsOf = (plan) => egressPaths(plan, false);
const unreadPathsOf = (plan) => egressPaths(plan, true);
const ASG = 'azurerm_application_security_group';
const RULE = 'azurerm_network_security_rule';
const az = (plan, type, name, values, expressions = {}) => withResource(plan, { address: `${type}.${name}`, type, provider: 'azurerm', values }, expressions);

function azurePair() {
  const plan = fixture('azure');
  const nic = (word) => resources(plan, 'azurerm_network_interface').find((n) => n.address.includes(word)).address;
  const association = 'azurerm_network_interface_application_security_group_association';
  az(plan, ASG, 'a', { name: 'a' });
  az(plan, ASG, 'b', { name: 'b' });
  az(plan, association, 'a', {}, { network_interface_id: refs(`${nic('public')}.id`, nic('public')), application_security_group_id: refs(`${ASG}.a.id`, `${ASG}.a`) });
  az(plan, association, 'b', {}, { network_interface_id: refs(`${nic('private')}.id`, nic('private')), application_security_group_id: refs(`${ASG}.b.id`, `${ASG}.b`) });
  const app = resources(plan, 'azurerm_network_security_group').find((n) => n.address.includes('app'));
  az(plan, RULE, 'in', { name: 'in', direction: 'Inbound', access: 'Allow', priority: 100, protocol: 'Tcp', source_port_range: '*', destination_port_range: '443', destination_address_prefix: '*', network_security_group_name: app.values.name, source_application_security_group_ids: ['x'] }, { network_security_group_name: refs(`${app.address}.name`, app.address), source_application_security_group_ids: refs(`${ASG}.a.id`, `${ASG}.a`) });
  return plan;
}

function azureEgress(plan, name, values, expressions = {}, nsgWord = 'web') {
  const nsg = resources(plan, 'azurerm_network_security_group').find((n) => n.address.includes(nsgWord));
  return az(plan, RULE, name, { name, direction: 'Outbound', access: 'Deny', priority: 4000, protocol: '*', source_port_range: '*', source_address_prefix: '*', destination_port_range: '*', destination_address_prefix: '*', network_security_group_name: nsg.values.name, ...values }, { network_security_group_name: refs(`${nsg.address}.name`, nsg.address), ...expressions });
}

test('Azure の全宛先の拒否は、VNet の中も止める', () => {
  assert.equal(pathsOf(azureEgress(azurePair(), 'out', {})).length, 1);
  assert.equal(pathsOf(azureEgress(azurePair(), 'out', { destination_address_prefix: 'VirtualNetwork' })).length, 1);
});

test('Azure の Internet への拒否は、VNet の中を止めない', () => {
  const plan = azureEgress(azurePair(), 'out', { destination_address_prefix: 'Internet' });
  assert.deepEqual(pathsOf(plan), []);
  assert.ok(outbound(deriveModel(extractFacts(plan)), 'azurerm_network_security_group.web').concat(deriveModel(extractFacts(plan)).nodes.flatMap((n) => n.settings).filter((s) => s.label === 'アウトバウンド').map((s) => s.value)).some((v) => v.includes('拒否 Internet')));
});

test('Azure の宛先が ASG の許可は、その ASG の実体に届く', () => {
  const allowTo = (asg) => azureEgress(azureEgress(azurePair(), 'out', {}), 'toasg', { access: 'Allow', priority: 100, destination_address_prefix: undefined, destination_application_security_group_ids: ['x'] }, { destination_application_security_group_ids: refs(`${ASG}.${asg}.id`, `${ASG}.${asg}`) });
  assert.deepEqual(pathsOf(allowTo('b')), []);
  assert.equal(pathsOf(allowTo('a')).length, 1);
});

test('Azure の Internet への許可は、全宛先の拒否を打ち消さない', () => {
  assert.equal(pathsOf(azureEgress(azureEgress(azurePair(), 'out', {}), 'web', { access: 'Allow', priority: 100, destination_address_prefix: 'Internet' })).length, 1);
});

test('Azure の送信元を ASG で絞った拒否は、その実体だけに効く', () => {
  const denyFrom = (asg) => azureEgress(azurePair(), 'out', { source_address_prefix: undefined, source_application_security_group_ids: ['x'] }, { source_application_security_group_ids: refs(`${ASG}.${asg}.id`, `${ASG}.${asg}`) });
  assert.equal(pathsOf(denyFrom('a')).length, 1);
  assert.deepEqual(pathsOf(denyFrom('b')), []);
});

test('Azure の送信元を CIDR で絞った拒否は、当たると言い切らない', () => {
  assert.deepEqual(pathsOf(azureEgress(azurePair(), 'out', { source_address_prefix: '10.0.9.0/24' })), []);
});

test('Azure の向きの読めない規則があれば、言い切らない', () => {
  const plan = azureEgress(azurePair(), 'out', {});
  const nsg = resources(plan, 'azurerm_network_security_group').find((n) => n.address.includes('web'));
  az(plan, RULE, 'odd', { name: 'odd', access: 'Allow', priority: 100, protocol: '*', destination_port_range: '*', destination_address_prefix: '*', network_security_group_name: nsg.values.name }, { network_security_group_name: refs(`${nsg.address}.name`, nsg.address) });
  (plan.resource_changes ??= []).push({ address: `${RULE}.odd`, type: RULE, name: 'odd', mode: 'managed', change: { actions: ['create'], after: {}, after_unknown: { direction: true } } });
  assert.deepEqual(pathsOf(plan), []);
  assert.notDeepEqual(unreadPathsOf(plan), []);
});

const FIREWALL = 'google_compute_firewall';
const network = { network: refs('google_compute_network.main.id', 'google_compute_network.main') };
const gcpFirewall = (plan, name, values, expressions = network, unknown) => {
  const address = `${FIREWALL}.${name}`;
  withResource(plan, { address, type: FIREWALL, provider: 'google', values: { name, direction: 'EGRESS', priority: 1000, allow: [], deny: [], ...values } }, expressions);
  if (unknown) (plan.resource_changes ??= []).push({ address, type: FIREWALL, name, mode: 'managed', change: { actions: ['create'], after: {}, after_unknown: unknown } });
  return plan;
};

function gcpClosed() {
  const plan = fixture('gcp');
  resources(plan, 'google_compute_instance').forEach((instance, i) => {
    instance.values.tags = [`t${i}`, 'all'];
  });
  gcpFirewall(plan, 'in', { direction: 'INGRESS', allow: [{ protocol: 'tcp', ports: ['443'] }], source_tags: ['all'] });
  return gcpFirewall(plan, 'deny', { deny: [{ protocol: 'all', ports: [] }], destination_ranges: ['0.0.0.0/0'] });
}

test('GCP の全宛先の拒否で届かない組を出す。優先する許可があれば出さない', () => {
  assert.ok(pathsOf(gcpClosed()).length > 0);
  assert.deepEqual(pathsOf(gcpFirewall(gcpClosed(), 'ok', { priority: 100, allow: [{ protocol: 'all', ports: [] }], destination_ranges: ['0.0.0.0/0'] })), []);
});

test('GCP の対象の読めない許可があれば、届かないと言わず、言い切れない組として残す', () => {
  const plan = gcpFirewall(gcpClosed(), 'unread', { priority: 100, allow: [{ protocol: 'all', ports: [] }] }, { ...network, target_tags: refs('var.tags') }, { target_tags: true });
  assert.deepEqual(pathsOf(plan), []);
  assert.notDeepEqual(unreadPathsOf(plan), []);
});

test('GCP のネットワークを名前で書いた許可も読む。読めないネットワークの許可があれば言い切らない', () => {
  const name = resources(fixture('gcp'), 'google_compute_network')[0].values.name;
  const named = extractFacts(gcpFirewall(gcpClosed(), 'named', { priority: 100, network: name, allow: [{ protocol: 'all', ports: [] }] }, { network: { constant_value: name } }));
  assert.deepEqual(named.relations.filter((r) => r.type === 'egress-blocked' && !r.detail.unread), []);
  assert.ok(named.relations.some((r) => r.type === 'firewall-egress' && r.detail.access === 'allow' && r.detail.rule === `${FIREWALL}.named`));
  assert.deepEqual(pathsOf(gcpFirewall(gcpClosed(), 'other', { priority: 100, network: 'no-such-network', allow: [{ protocol: 'all', ports: [] }] }, { network: { constant_value: 'no-such-network' } })), []);
});

test('GCP の番号のプロトコルも名前と同じに読む', () => {
  const plan = gcpFirewall(fixture('gcp'), 'n', { deny: [{ protocol: '6', ports: ['443'] }], destination_ranges: ['0.0.0.0/0'] });
  assert.ok(extractFacts(plan).relations.filter((r) => r.type === 'firewall-egress').every((r) => r.detail.ports.protocol === 'tcp'));
});

const grantsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: '手書き' })).relations.filter((r) => r.type === 'grant');
const gcpMember = (values, expressions) => ({ type: 'google_project_iam_member', name: 'm', values: { project: 'p', member: 'serviceAccount:a@p.iam.gserviceaccount.com', ...values }, expressions });
const azureAssignment = (values, expressions) => ({ type: 'azurerm_role_assignment', name: 'a', values: { principal_id: 'p', ...values }, expressions });

test('GCP の読み書きの役割と、権限を変える操作を分ける', () => {
  assert.equal(grantsOf([gcpMember({ role: 'roles/editor' })])[0].detail.operation, 'read+write');
  assert.equal(grantsOf([gcpMember({ role: 'roles/storage.objectCreator' })])[0].detail.operation, 'write');
  const custom = { type: 'google_project_iam_custom_role', name: 'c', values: { role_id: 'c', project: 'p', permissions: ['resourcemanager.projects.setIamPolicy'] } };
  assert.deepEqual(grantsOf([custom, gcpMember({}, { role: reference('google_project_iam_custom_role.c.id') })])[0].detail.operations, { 'resourcemanager:projects.setIamPolicy': 'permission' });
});

test('Azure の読み書きの役割と、権限を変える操作を分ける', () => {
  const named = (role_definition_name) => grantsOf([azureAssignment({ scope: '/subscriptions/s', role_definition_name })])[0].detail.operation;
  assert.equal(named('Contributor'), 'read+write');
  assert.equal(named('Storage Blob Data Contributor'), 'read+write');
  const account = { type: 'azurerm_storage_account', name: 's', values: { name: 's', resource_group_name: 'rg' } };
  const definition = { type: 'azurerm_role_definition', name: 'd', values: { name: 'd', scope: '/subscriptions/s', permissions: [{ actions: ['Microsoft.Authorization/roleAssignments/write', 'Microsoft.Authorization/roleAssignments/read'] }] } };
  const [grant] = grantsOf([account, definition, azureAssignment({}, { scope: reference('azurerm_storage_account.s.id'), role_definition_id: reference('azurerm_role_definition.d.role_definition_resource_id') })]);
  assert.deepEqual(grant.detail.operations, { 'Microsoft.Authorization/roleAssignments/write': 'permission', 'Microsoft.Authorization/roleAssignments/read': 'read' });
});

test('Azure の CIDR の拒否は、相手のサブネットを含めば止まる', () => {
  assert.equal(pathsOf(azureEgress(azurePair(), 'out', { destination_address_prefix: '10.0.0.0/8' })).length, 1);
  assert.deepEqual(pathsOf(azureEgress(azurePair(), 'out', { destination_address_prefix: '192.168.0.0/16' })), []);
});

test('Azure の送信元を CIDR で絞った拒否は、送信元のサブネットを含めば効く', () => {
  assert.equal(pathsOf(azureEgress(azurePair(), 'out', { source_address_prefix: '10.0.1.0/24' })).length, 1);
});

test('GCP のカスタムルートを読む', () => {
  assert.deepEqual(extractFacts(fixture('gcp')).meta.unsupported, {});
});

test('Azure の ASG が解決できない許可があれば、言い切らない', () => {
  const plan = azureEgress(azurePair(), 'out', {});
  assert.deepEqual(pathsOf(azureEgress(plan, 'lost', { access: 'Allow', priority: 100, source_address_prefix: undefined, source_application_security_group_ids: ['/subscriptions/x/asg'] })), []);
  assert.deepEqual(pathsOf(azureEgress(azureEgress(azurePair(), 'out', {}), 'lost', { access: 'Allow', priority: 100, destination_address_prefix: undefined, destination_application_security_group_ids: ['/subscriptions/x/asg'] })), []);
});

test('GCP の別プロジェクトの URL は、同じ名前のネットワークに当てない', () => {
  const name = resources(fixture('gcp'), 'google_compute_network')[0].values.name;
  const url = `https://www.googleapis.com/compute/v1/projects/other/global/networks/${name}`;
  const plan = fixture('gcp');
  resources(plan, 'google_compute_network')[0].values.project = 'demo';
  const facts = extractFacts(gcpFirewall(plan, 'other', { deny: [{ protocol: 'all', ports: [] }], network: url, destination_ranges: ['0.0.0.0/0'] }, { network: { constant_value: url } }));
  assert.ok(!facts.relations.some((r) => r.type === 'firewall-egress' && r.detail.access === 'deny'));
});
