// 複数 NIC の公開の判定。NIC ごとに「NIC の NSG + その NIC のサブネットの NSG」で読み、公開 IP のある NIC の結果を OR する。
// 入力は model/fixtures/review/fix6-azure/ の実物: 1vm-2nics.json は azure-quickstart-templates、multi-nic/ は実際の terraform plan（main.tf から取得）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';
import { arm } from '../iac/arm/index.mjs';
import { reference, toPlan } from '../iac/intermediate.mjs';
import { checkAll } from '../iac/unread-invariant.mjs';
import { planPositions } from '../iac/plan-positions.mjs';

const fixture = (path) => new URL(`../../fixtures/review/fix6-azure/${path}`, import.meta.url);
const plan = JSON.parse(readFileSync(fixture('multi-nic/plan.json'), 'utf8'));
const facts = extractFacts(plan);

const exposure = (f, id) => f.resources.find((r) => r.id === id)?.exposure;
const access = (f, id) => f.relations.filter((r) => r.type === 'internet-access' && r.to === id);
const RDP = [{ protocol: 'tcp', from: 3389, to: 3389 }];

test('ARM の 1vm-2nics: 公開 IP の NIC の NSG が開き、もう 1 つの NIC のサブネットの NSG が閉じていても公開', () => {
  const f = extractFacts(arm.read({ path: 'main.json', doc: JSON.parse(readFileSync(fixture('1vm-2nics.json'), 'utf8')) }).plan);
  const vm = 'azurerm_windows_virtual_machine.VM-MultiNic';
  assert.equal(exposure(f, vm), 'public');
  assert.deepEqual(access(f, vm).map((r) => r.detail.ports), [RDP]);
});

test('terraform の実 plan: VM は公開 IP の NIC の NSG で決まる', () => {
  assert.equal(exposure(facts, 'azurerm_linux_virtual_machine.open'), 'public');
  assert.deepEqual(access(facts, 'azurerm_linux_virtual_machine.open').map((r) => r.detail.ports), [RDP]);
});

test('terraform の実 plan: 公開 IP の無い NIC の NSG が開いていても、VM は公開にならない', () => {
  assert.equal(exposure(facts, 'azurerm_linux_virtual_machine.shut'), 'private');
  assert.deepEqual(access(facts, 'azurerm_linux_virtual_machine.shut'), []);
});

test('terraform の実 plan: スケールセットも NIC のブロックごとに決まる', () => {
  assert.equal(exposure(facts, 'azurerm_linux_virtual_machine_scale_set.open'), 'public');
  assert.deepEqual(access(facts, 'azurerm_linux_virtual_machine_scale_set.open').map((r) => r.detail.ports), [RDP]);
  assert.equal(exposure(facts, 'azurerm_linux_virtual_machine_scale_set.shut'), 'private');
});

test('terraform の実 plan: 図の置き場所には、公開 IP の無い NIC の NSG も残る', () => {
  const nsgs = facts.relations.filter((r) => r.type === 'in-firewall' && r.from === 'azurerm_linux_virtual_machine.shut').map((r) => r.to);
  assert.deepEqual(nsgs.toSorted(), ['azurerm_network_security_group.closed', 'azurerm_network_security_group.rdp']);
});

test('terraform の実 plan: 規則を書かない NSG は、どの通信も許可しない。plan の security_rule の未確定は読めないことを意味しない', () => {
  const after = plan.resource_changes.find((r) => r.address === 'azurerm_network_security_group.closed').change.after_unknown;
  assert.equal(after.security_rule, true);
  assert.equal(exposure(facts, 'azurerm_linux_virtual_machine.shut'), 'private');
});

test('multi-nic の plan の全位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const { count, problems } = checkAll(facts, planPositions(plan, 'after_unknown', extractFacts));
  assert.ok(count > 300);
  assert.deepEqual(problems, []);
});

test('手書き: NIC の列に読めない項目があれば、ほかの NIC が閉じていても private にしない', () => {
  const nsg = { type: 'azurerm_network_security_group', name: 'g', values: { name: 'g', resource_group_name: 'rg', security_rule: [] } };
  const nic = { type: 'azurerm_network_interface', name: 'n', values: { name: 'n', resource_group_name: 'rg' }, expressions: { network_security_group_id: reference('azurerm_network_security_group.g.id') } };
  const vm = (ids) => ({ type: 'azurerm_linux_virtual_machine', name: 'm', values: { name: 'm', resource_group_name: 'rg', network_interface_ids: ids }, unknown: { network_interface_ids: ids.map(() => true) }, expressions: { network_interface_ids: reference('azurerm_network_interface.n.id') } });
  const state = (ids) => exposure(extractFacts(toPlan({ resources: [nsg, nic, vm(ids)], generatedFrom: '手書き' })), 'azurerm_linux_virtual_machine.m');
  assert.equal(state([null]), 'private');
  assert.equal(state([null, null]), 'unknown');
});

test('手書き: 役割の割り当ての principal_id が主体でないリソースの属性でも、権限は外部の主体で残る', () => {
  const resources = [
    { type: 'azurerm_storage_account', name: 's', values: { name: 's', resource_group_name: 'rg' } },
    { type: 'azurerm_key_vault', name: 'k', values: { name: 'k', resource_group_name: 'rg' } },
    { type: 'azurerm_role_assignment', name: 'a', values: { role_definition_name: 'Reader' }, unknown: { principal_id: true }, expressions: { principal_id: reference('azurerm_key_vault.k.tenant_id'), scope: reference('azurerm_storage_account.s.id') } },
  ];
  const grants = extractFacts(toPlan({ resources, generatedFrom: '手書き' })).relations.filter((r) => r.type === 'grant');
  assert.deepEqual(grants.map((r) => [r.from, r.to]), [['azurerm_external_principal.azurerm_role_assignment_a', 'azurerm_storage_account.s']]);
});
