// GCP と Azure の送信ルールを、付属の plan に足して通しで確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from './facts.mjs';
import { deriveModel } from '../derive/model.mjs';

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
