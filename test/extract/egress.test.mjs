import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../../model/extract/facts.mjs';
import { reference, toPlan } from '../../model/extract/iac/intermediate.mjs';

const ref = (address) => reference(`${address}.id`, address);
const network = { type: 'google_compute_network', name: 'n', values: { name: 'n' } };
const subnet = (name, cidr) => ({ type: 'google_compute_subnetwork', name, values: { name, ip_cidr_range: cidr }, expressions: { network: ref('google_compute_network.n') } });
const vm = (name, subnetName) => ({ type: 'google_compute_instance', name, values: { name, zone: 'us-central1-a', tags: [name] }, expressions: { network_interface: [{ subnetwork: ref(`google_compute_subnetwork.${subnetName}`) }] } });
const firewall = (name, values, unknown) => ({ type: 'google_compute_firewall', name, values: { name, direction: 'EGRESS', priority: 1000, allow: [], deny: [], ...values }, expressions: { network: ref('google_compute_network.n') }, ...(unknown ? { unknown } : {}) });
const ingress = firewall('in', { direction: 'INGRESS', allow: [{ protocol: 'tcp', ports: ['443'] }], source_tags: ['a'], target_tags: ['b'] });
const pair = [network, subnet('sa', '10.0.1.0/24'), subnet('sb', '10.0.2.0/24'), vm('a', 'sa'), vm('b', 'sb'), ingress];
const egressPairs = (unread) => (relations) => relations.filter((r) => r.type === 'egress-blocked' && Boolean(r.detail.unread) === unread).map((r) => [r.from, r.to]);
const blocked = egressPairs(false);
const relationsOf = (rules) => extractFacts(toPlan({ resources: [...pair, ...rules], generatedFrom: 'test' }), {}).relations;
const pairs = (...rules) => blocked(relationsOf(rules));
const unreadPairs = (...rules) => egressPairs(true)(relationsOf(rules));
const denyAll = (values = {}, name = 'deny') => firewall(name, { deny: [{ protocol: 'all' }], destination_ranges: ['0.0.0.0/0'], ...values });
const allowOut = (name, values) => firewall(name, { allow: [{ protocol: 'tcp', ports: ['443'] }], destination_ranges: ['0.0.0.0/0'], ...values });
const AB = [['google_compute_instance.a', 'google_compute_instance.b']];

test('全宛先の拒否があれば届かない', () => {
  assert.deepEqual(pairs(denyAll()), AB);
});

test('拒否より優先する許可があれば、届かないとは言わない', () => {
  assert.deepEqual(pairs(denyAll(), allowOut('ok', { priority: 100, destination_ranges: ['10.0.0.0/8'] })), []);
});

test('同じか低い優先度の許可は、拒否に負ける', () => {
  assert.deepEqual(pairs(denyAll(), allowOut('same', { priority: 1000 })), AB);
  assert.deepEqual(pairs(denyAll(), allowOut('lower', { priority: 2000 })), AB);
});

test('拒否が許可のポートを覆わなければ、届かないとは言わない', () => {
  assert.deepEqual(pairs(denyAll({ deny: [{ protocol: 'tcp', ports: ['80'] }] })), []);
});

test('宛先が一部の拒否と、読めないルールでは言い切らない', () => {
  assert.deepEqual(pairs(denyAll({ destination_ranges: ['192.168.0.0/16'] })), []);
  assert.deepEqual(pairs(denyAll(), firewall('unread', { priority: 1 }, { destination_ranges: true })), []);
  assert.deepEqual(unreadPairs(denyAll(), firewall('unread', { priority: 1 }, { destination_ranges: true })), AB);
});

test('送信のルールが無ければ、届かないとは言わない', () => {
  assert.deepEqual(pairs(), []);
});

test('拒否の CIDR が相手のサブネットを含めば止まる。重ならなければ止まらない', () => {
  assert.deepEqual(pairs(denyAll({ destination_ranges: ['10.0.0.0/8'] })), AB);
  assert.deepEqual(pairs(denyAll({ destination_ranges: ['10.0.2.128/25'] })), [], '一部だけの重なりでは言い切らない');
});

test('許可の CIDR が相手のサブネットと重ならなければ、拒否を打ち消さない', () => {
  assert.deepEqual(pairs(denyAll(), allowOut('ok', { priority: 100, destination_ranges: ['172.16.0.0/12'] })), AB);
  assert.deepEqual(pairs(denyAll(), allowOut('ok', { priority: 100, destination_ranges: ['10.0.2.0/24'] })), []);
});

test('優先する許可は、ポートとプロトコルが重なるときだけ拒否を打ち消す', () => {
  const allowPorts = (protocol, ports) => allowOut('ok', { priority: 100, allow: [{ protocol, ports }] });
  assert.deepEqual(pairs(denyAll(), allowPorts('tcp', ['400-500'])), []);
  assert.deepEqual(pairs(denyAll(), allowPorts('tcp', [])), []);
  assert.deepEqual(pairs(denyAll(), allowPorts('tcp', ['80'])), AB);
  assert.deepEqual(pairs(denyAll(), allowPorts('udp', ['443'])), AB);
});

const fixture = () => JSON.parse(readFileSync(new URL('../fixtures/azure/plan.json', import.meta.url), 'utf8'));
const refs = (...r) => ({ references: r });
const ASG = 'azurerm_application_security_group';
const RULE = 'azurerm_network_security_rule';
const NSG = 'azurerm_network_security_group';

function withResource(plan, type, name, values, expressions = {}) {
  const address = `${type}.${name}`;
  plan.planned_values.root_module.resources.push({ mode: 'managed', provider_name: 'azurerm', address, type, name, values });
  plan.configuration.root_module.resources.push({ mode: 'managed', type, name, address, expressions });
  return plan;
}

function azurePair() {
  const plan = fixture();
  const association = 'azurerm_network_interface_application_security_group_association';
  withResource(plan, ASG, 'a', { name: 'a' });
  withResource(plan, ASG, 'b', { name: 'b' });
  withResource(plan, association, 'a', {}, { network_interface_id: refs('azurerm_network_interface.public.id', 'azurerm_network_interface.public'), application_security_group_id: refs(`${ASG}.a.id`, `${ASG}.a`) });
  withResource(plan, association, 'b', {}, { network_interface_id: refs('azurerm_network_interface.private.id', 'azurerm_network_interface.private'), application_security_group_id: refs(`${ASG}.b.id`, `${ASG}.b`) });
  return withResource(plan, RULE, 'in', { name: 'in', direction: 'Inbound', access: 'Allow', priority: 100, protocol: 'Tcp', source_port_range: '*', destination_port_range: '443', destination_address_prefix: '*', network_security_group_name: 'app-nsg', source_application_security_group_ids: ['x'] }, { network_security_group_name: refs(`${NSG}.app.name`, `${NSG}.app`), source_application_security_group_ids: refs(`${ASG}.a.id`, `${ASG}.a`) });
}

const outbound = (plan, name, values, expressions = {}, nsg = 'web') =>
  withResource(plan, RULE, name, { name, direction: 'Outbound', access: 'Deny', priority: 4000, protocol: '*', source_port_range: '*', source_address_prefix: '*', destination_port_range: '*', destination_address_prefix: '*', network_security_group_name: `${nsg}-nsg`, ...values }, { network_security_group_name: refs(`${NSG}.${nsg}.name`, `${NSG}.${nsg}`), ...expressions });
const azurePaths = (plan) => blocked(extractFacts(plan).relations);
const PUBLIC_PRIVATE = [['azurerm_linux_virtual_machine.public', 'azurerm_linux_virtual_machine.private']];

test('ファイアウォールに付いた拒否も、そのメンバーに効く', () => {
  assert.deepEqual(azurePaths(outbound(azurePair(), 'out', {})), PUBLIC_PRIVATE);
});

test('組ごとに独立に効く: 別の組の許可は、拒否を打ち消さない', () => {
  const plan = withResource(azurePair(), NSG, 'nic', { name: 'nic-nsg' });
  withResource(plan, 'azurerm_network_interface_security_group_association', 'nic', {}, { network_interface_id: refs('azurerm_network_interface.public.id', 'azurerm_network_interface.public'), network_security_group_id: refs(`${NSG}.nic.id`, `${NSG}.nic`) });
  outbound(plan, 'deny', {}, {}, 'nic');
  assert.deepEqual(azurePaths(outbound(plan, 'allow', { access: 'Allow', priority: 100 })), PUBLIC_PRIVATE);
});

test('宛先がファイアウォールの拒否は、そのメンバーへの通信だけを止める', () => {
  const denyTo = (asg) => outbound(azurePair(), 'out', { destination_address_prefix: undefined, destination_application_security_group_ids: ['x'] }, { destination_application_security_group_ids: refs(`${ASG}.${asg}.id`, `${ASG}.${asg}`) });
  assert.deepEqual(azurePaths(denyTo('b')), PUBLIC_PRIVATE);
  assert.deepEqual(azurePaths(denyTo('a')), []);
});

test('送信元の CIDR が読めない値の拒否では言い切らない', () => {
  assert.deepEqual(azurePaths(outbound(azurePair(), 'out', { source_address_prefix: 'AzureLoadBalancer' })), []);
});
