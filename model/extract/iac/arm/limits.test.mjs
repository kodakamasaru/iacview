// ARM の入力の上限と、機密の値。入力はすべて手書きのテンプレートで、bicep build の出力ではない。
// 暴走の確認は別のプロセスで、メモリと時間を区切って走らせる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { arm } from './index.mjs';

const CLI = fileURLToPath(new URL('../../../cli.mjs', import.meta.url));
const template = (fields) => ({ $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#', contentVersion: '1.0.0.0', ...fields });
const account = (fields = {}) => ({ type: 'Microsoft.Storage/storageAccounts', apiVersion: '2023-01-01', name: 's', location: 'x', sku: { name: 'Standard_LRS' }, properties: {}, ...fields });
const factsOf = (doc) => {
  const { plan, sources, ...scanned } = arm.read({ path: 't.json', doc });
  return extractFacts(plan, sources, scanned);
};

/** 別のプロセスで読む。止まらない入力でも、テストを巻き込まない */
function extractIsolated(doc) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-arm-'));
  try {
    const path = join(dir, 't.json');
    writeFileSync(path, JSON.stringify(doc));
    const run = spawnSync(process.execPath, ['--max-old-space-size=512', CLI, 'extract', path], { encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 28 });
    assert.equal(run.status, 0, run.stderr.slice(0, 300));
    return JSON.parse(run.stdout);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const hasNote = (facts, text) => facts.meta.unreadModules.some((note) => note.includes(text));

test('手書き: copy の件数が上限を超えたら、展開せずに未読に残す', () => {
  const facts = extractIsolated(template({ resources: [account({ name: "[concat('s',copyIndex())]", copy: { name: 'c', count: 100000000 } })] }));
  assert.ok(hasNote(facts, 'copy'));
  assert.equal(facts.resources.filter((r) => r.type === 'azurerm_storage_account').length, 1);
});

test('手書き: 上限ちょうどの copy は展開する', () => {
  const facts = factsOf(template({ resources: [account({ name: "[concat('s',copyIndex())]", copy: { name: 'c', count: 800 } })] }));
  assert.equal(facts.resources.filter((r) => r.type === 'azurerm_storage_account').length, 800);
  assert.deepEqual(facts.meta.unreadModules, []);
});

test('手書き: 変数とプロパティの copy の件数も上限で止まる', () => {
  const facts = extractIsolated(template({
    variables: { copy: [{ name: 'many', count: 100000000, input: 'x' }] },
    resources: [account({ tags: { a: "[string(length(variables('many')))]" }, properties: { copy: [{ name: 'ips', count: 100000000, input: { value: 'x' } }] } })],
  }));
  assert.ok(hasNote(facts, 'copy'));
});

test('手書き: 負の件数と数でない件数は、未読に残す', () => {
  assert.ok(hasNote(factsOf(template({ resources: [account({ copy: { name: 'c', count: -1 } })] })), 'copy'));
  assert.ok(hasNote(factsOf(template({ resources: [account({ copy: { name: 'c', count: 'x' } })] })), 'copy'));
});

test('手書き: range の件数が上限を超えたら、未確定にして未読に残す', () => {
  const facts = extractIsolated(template({ resources: [account({ tags: { a: '[length(range(0,2000000000))]' } })] }));
  assert.ok(hasNote(facts, 'range'));
  assert.equal(factsOf(template({ resources: [account({ tags: { a: '[string(length(range(0,10000)))]' } })] })).configs['azurerm_storage_account.s'].config.find((c) => c.key === 'tags').children[0].value, '10000');
});

const fn = (value) => ({ parameters: [], output: { type: 'string', value } });

test('手書き: 自分を呼ぶ関数は、読めない値にして未読に残す', () => {
  const facts = extractIsolated(template({ functions: [{ namespace: 'a', members: { f: fn('[concat(a.f(),a.f())]') } }], resources: [account({ name: '[a.f()]' })] }));
  assert.ok(hasNote(facts, 'a.f'));
});

test('手書き: 互いに呼ぶ関数も止まり、自分を呼ばない関数は読める', () => {
  const members = { f: fn('[a.g()]'), g: fn('[a.f()]'), h: fn("[concat(a.k(),a.k())]"), k: fn('x') };
  const facts = factsOf(template({ functions: [{ namespace: 'a', members }], resources: [account({ name: '[a.f()]' }), account({ name: '[a.h()]', type: 'Microsoft.KeyVault/vaults', properties: {} })] }));
  assert.ok(hasNote(facts, 'a.f') || hasNote(facts, 'a.g'));
  assert.ok(facts.resources.some((r) => r.values.name === 'xx'));
});

test('手書き: 呼び出しが倍々に増える関数は、評価の上限で止まる', () => {
  const members = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, fn(i === 39 ? 'x' : `[concat(a.f${i + 1}(),a.f${i + 1}())]`)]));
  const facts = extractIsolated(template({ functions: [{ namespace: 'a', members }], resources: [account({ name: '[a.f0()]' })] }));
  assert.ok(facts.meta.unreadModules.length > 0);
});

test('手書き: 変数で倍々に増える配列は、大きさの上限で止まる', () => {
  const variables = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`v${i}`, i === 0 ? ['x'] : `[createArray(variables('v${i - 1}'),variables('v${i - 1}'))]`]));
  const facts = extractIsolated(template({ variables, resources: [account({ tags: { a: "[string(variables('v39'))]" } })] }));
  assert.ok(hasNote(facts, '上限'));
});

test('手書き: copy を重ねても、リソースの総数の上限で止まる', () => {
  const child = (resources) => ({ type: 'Microsoft.Storage/storageAccounts', apiVersion: '2023-01-01', name: "[concat('s',copyIndex())]", location: 'x', sku: { name: 'Standard_LRS' }, properties: {}, copy: { name: `c${resources?.length ?? 0}`, count: 800 }, ...(resources ? { resources } : {}) });
  const facts = extractIsolated(template({ resources: [child([child([child()])])] }));
  assert.ok(hasNote(facts, '上限'));
});

const SECRETS = ['AciSecureValue2', 'ConnStrSecret3', 'AcctKeySecret4', 'VaultValue5', 'PfxData6', 'ExtensionKey7', 'ApiSecretValue8'];

test('手書き: ARM に平文で書いた機密の値が、正本に残らない', () => {
  const facts = factsOf(template({ resources: [
    { type: 'Microsoft.ContainerInstance/containerGroups', apiVersion: '2023-05-01', name: 'cg', location: 'x', properties: { osType: 'Linux', containers: [{ name: 'c', properties: { image: 'i', environmentVariables: [{ name: 'P', secureValue: 'AciSecureValue2' }] } }] } },
    { type: 'Microsoft.Web/sites', apiVersion: '2023-01-01', name: 'w', location: 'x', properties: { siteConfig: { connectionStrings: [{ name: 'db', type: 'SQLAzure', connectionString: 'Server=x;Password=ConnStrSecret3' }] } } },
    account({ properties: { azureFilesIdentityBasedAuthentication: { activeDirectoryProperties: { accountKey: 'AcctKeySecret4' } } } }),
    { type: 'Microsoft.KeyVault/vaults/secrets', apiVersion: '2023-07-01', name: 'kv/s', properties: { value: 'VaultValue5' } },
    { type: 'Microsoft.Network/applicationGateways', apiVersion: '2023-05-01', name: 'ag', location: 'x', properties: { sslCertificates: [{ name: 'c', properties: { data: 'PfxData6', password: 'x' } }] } },
    { type: 'Microsoft.Compute/virtualMachines/extensions', apiVersion: '2023-07-01', name: 'vm/e', location: 'x', properties: { publisher: 'p', type: 't', protectedSettings: { commandToExecute: 'ExtensionKey7' } } },
    { type: 'Microsoft.App/containerApps', apiVersion: '2023-05-01', name: 'a', location: 'x', properties: { configuration: { secrets: [{ name: 's', value: 'ApiSecretValue8' }] } } },
  ] }));
  const text = JSON.stringify(facts);
  assert.deepEqual(SECRETS.filter((secret) => text.includes(secret)), []);
});

test('手書き: 秘密の語を含む真偽の設定は、値を読める', () => {
  const vm = { type: 'Microsoft.Compute/virtualMachines', apiVersion: '2023-07-01', name: 'm', location: 'x', properties: { osProfile: { adminUsername: 'a', adminPassword: 'x', linuxConfiguration: { disablePasswordAuthentication: true } } } };
  const { config } = factsOf(template({ resources: [vm] })).configs['azurerm_linux_virtual_machine.m'];
  assert.equal(config.find((c) => c.key === 'disable_password_authentication')?.value, 'true');
  assert.equal(config.find((c) => c.key === 'admin_password')?.value, '(sensitive)');
});
