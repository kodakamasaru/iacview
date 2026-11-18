// azapi_resource の読み替え。入力は model/fixtures/review/fix6-azure/azapi/ の実際の terraform plan（main.tf から取得）。手書きの入力はテスト名に書く。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';
import { arm } from '../iac/arm/index.mjs';
import { toPlan } from '../iac/intermediate.mjs';
import { summaryOf, weakened } from '../iac/unread-invariant.mjs';
import { planPositions } from '../iac/plan-positions.mjs';

const configValue = (facts, address, key) => facts.configs[address].config.find((entry) => entry.key === key)?.value;
const plan = JSON.parse(readFileSync(new URL('../../fixtures/review/fix6-azure/azapi/plan.json', import.meta.url), 'utf8'));
const facts = extractFacts(plan);
const resource = (f, id) => f.resources.find((r) => r.id === id);
const relations = (f, type, to) => f.relations.filter((r) => r.type === type && r.to === to);

test('type の ARM の種類が Terraform の種類になる。表に無い種類は未対応の件数に残る', () => {
  assert.equal(resource(facts, 'azapi_resource.open_storage').type, 'azurerm_storage_account');
  assert.equal(resource(facts, 'azapi_resource.vm').type, 'azurerm_linux_virtual_machine');
  assert.equal(resource(facts, 'azapi_resource.sql').type, 'azurerm_mssql_server');
  assert.deepEqual(facts.meta.unsupported, { azapi_resource: 1 });
});

test('body は ARM の入口と同じ読み替えで読む: ストレージの公開と匿名のコンテナ', () => {
  assert.equal(resource(facts, 'azapi_resource.closed_storage').exposure, 'private');
  assert.equal(resource(facts, 'azapi_resource.open_storage').exposure, 'public');
  assert.deepEqual(relations(facts, 'internet-access', 'azapi_resource.open_storage').map((r) => r.detail.via).toSorted(), ['acl', 'endpoint']);
});

test('parent_id が親の属性になる: サブネットの NSG、別の規則、ファイアウォールの規則', () => {
  assert.deepEqual(facts.relations.filter((r) => r.type === 'in-network').map((r) => [r.from, r.to]), [['azapi_resource.subnet', 'azapi_resource.vnet']]);
  assert.equal(resource(facts, 'azapi_resource.sql').exposure, 'public');
});

test('本体の規則と別の規則が NSG に集まり、VM の公開を決める', () => {
  const [access] = relations(facts, 'internet-access', 'azapi_resource.vm');
  assert.equal(resource(facts, 'azapi_resource.vm').exposure, 'public');
  assert.deepEqual(access.detail.ports.map((p) => p.from).toSorted((a, b) => a - b), [22, 443]);
});

test('役割の割り当ては parent_id が範囲で、body の参照が主体になる', () => {
  const [grant] = relations(facts, 'grant', 'azapi_resource.closed_storage');
  assert.equal(grant.from, 'azapi_resource.vm.identity');
  assert.deepEqual(grant.detail.scope, { targets: 'listed', actions: 'all' });
});

test('body の秘密の属性は伏せる', () => {
  assert.equal(configValue(facts, 'azapi_resource.sql', 'administrator_login_password'), '(sensitive)');
  assert.ok(!JSON.stringify(facts).includes('Not-a-real-password'));
});

const handWritten = (body, unknown) => extractFacts(toPlan({ resources: [{ type: 'azapi_resource', name: 's', values: { type: 'Microsoft.Storage/storageAccounts@2023-01-01', name: 's', body }, unknown }], generatedFrom: '手書き' }));

test('手書き: body の全体が読めなければ、公開は読めない', () => {
  assert.equal(resource(handWritten(undefined, { body: true }), 'azapi_resource.s').exposure, 'unknown');
});

test('手書き: 古い azapi の body は JSON の文字列', () => {
  assert.equal(resource(handWritten(JSON.stringify({ properties: { publicNetworkAccess: 'Disabled' } })), 'azapi_resource.s').exposure, 'private');
  assert.equal(resource(handWritten('{壊れた JSON'), 'azapi_resource.s').exposure, 'public');
});

test('同じ実体は IaC が違っても同じ事実: ARM と azapi のストレージ', () => {
  const doc = { resources: [{ type: 'Microsoft.Storage/storageAccounts', apiVersion: '2023-01-01', name: 'azapiopen', location: 'japaneast', kind: 'StorageV2', sku: { name: 'Standard_LRS' }, properties: { allowBlobPublicAccess: true } }] };
  const armFacts = extractFacts(arm.read({ path: 'main.json', doc }).plan);
  const fromArm = armFacts.resources[0];
  const fromAzapi = resource(facts, 'azapi_resource.open_storage');
  assert.deepEqual([fromAzapi.type, fromAzapi.exposure, configValue(facts, fromAzapi.id, 'account_tier'), configValue(facts, fromAzapi.id, 'account_replication_type'), configValue(facts, fromAzapi.id, 'account_kind')], [fromArm.type, fromArm.exposure, configValue(armFacts, fromArm.id, 'account_tier'), configValue(armFacts, fromArm.id, 'account_replication_type'), configValue(armFacts, fromArm.id, 'account_kind')]);
});

// type は azapi の必須の属性で、plan の前に決まる。読めなければ種類が決まらず、未対応の件数に残る
const EXCLUDED = /^\w+ azapi_resource\.\w+\.type$/;

for (const kind of ['after_unknown', 'sensitive']) {
  test(`azapi の plan の全位置を ${kind} に変えても、落ちず、弱まらない`, () => {
    const base = summaryOf(facts);
    const positions = [...planPositions(plan, kind, extractFacts)].filter(({ label }) => !EXCLUDED.test(label));
    assert.ok(positions.length > 200, `${positions.length} か所`);
    assert.deepEqual(positions.flatMap(({ label, extract }) => weakened(base, extract()).map((found) => `${label}: ${found}`)), []);
  });
}
