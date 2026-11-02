import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permissionTable } from './permissionTable.mjs';
import { buildPermissionView } from './permission.mjs';
import { lookup } from '../facts/lookup.mjs';

const edge = (kind, source, target, extra = {}) => ({ id: `${kind}:${source}->${target}`, kind, source, target, label: '', actions: [], via: [], evidence: [], basis: 'resolved', ...extra });
const kinds = { fn: 'Function', api: 'API', role: 'Role', db: 'Table', 'all:db': '全リソース', 'preset:Full': '管理ポリシー' };
const relations = { read: { detail: { operations: { 'db:Get': 'read', 'db:Put': 'write' } } }, full: { detail: { access: 'all' } } };
const options = { kindOf: (id) => kinds[id] ?? id, relationOf: (id) => relations[id], trustedBy: () => [], serviceOf: () => 'db', baselineOf: () => ({ purposes: [], evidence: [] }) };

test('許可の線は、ロールを使うアクセス元と操作の種類を付けた行になる', () => {
  const view = { edges: [edge('runs-as', 'fn', 'role'), edge('allow', 'role', 'db', { actions: ['db:Get', 'db:Put'], via: ['read'] })] };
  const { rows } = permissionTable(view, options);
  assert.deepEqual(rows.map((r) => [r.sources.map((s) => s.id), r.role, r.target, r.operations]), [[['fn'], 'role', 'db', ['書き込み', '読み取り']]]);
});

test('内容の書かれていない許可は、ロールの種類を読む', () => {
  const details = { reader: { detail: { access: 'all', operation: 'read' } } };
  const { rows } = permissionTable({ edges: [edge('preset', 'role', 'preset:Reader', { via: ['reader'] })] }, { ...options, relationOf: (id) => details[id] });
  assert.deepEqual(rows[0].operations, ['読み取り']);
});

test('読めない操作は不明にする', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db', { actions: ['db:Odd'], via: ['read'] })] }, options);
  assert.deepEqual(rows[0].operations, ['不明']);
});

test('使うものが読めないロールは、信頼するサービスをアクセス元にする', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db')] }, { ...options, trustedBy: () => ['pods.eks.amazonaws.com'] });
  assert.deepEqual(rows[0].sources, [{ name: 'すべての EKS', kind: 'EKS', icon: 'aws-eks' }]);
});

test('信頼するサービスはサービス名で呼ぶ', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db')] }, { ...options, trustedBy: () => ['apigateway.amazonaws.com'] });
  assert.deepEqual(rows[0].sources.map((s) => s.kind), ['API Gateway']);
});

test('リソース側の許可は、ロールのない行になる', () => {
  const { rows } = permissionTable({ edges: [edge('resource-policy', 'api', 'fn')] }, options);
  assert.deepEqual(rows.map((r) => [r.role, r.sources, r.target]), [[null, [{ id: 'api', kind: 'API' }], 'fn']]);
});

test('全リソース許可になった管理ポリシーは、1 行にまとめる', () => {
  const via = { via: ['full'] };
  const view = { edges: [edge('preset', 'role', 'preset:Full', via), edge('allow-broad', 'role', 'all:db', via), edge('preset', 'role', 'preset:Other', { via: ['other'] })] };
  assert.deepEqual(permissionTable(view, options).rows.map((r) => [r.target, r.operations]), [['all:db', ['すべて']], ['preset:Other', ['不明']]]);
});

test('許可の見つからないロールは「なし」の行に出す', () => {
  const { rows } = permissionTable({ edges: [edge('runs-as', 'fn', 'role')] }, options);
  assert.deepEqual(rows.map((r) => [r.role, r.target, r.operations]), [['role', null, ['なし']]]);
});

test('線にしない基本の実行権限は、用途の行に出す', () => {
  const view = { edges: [edge('runs-as', 'fn', 'role'), edge('allow', 'role', 'db', { actions: ['db:Get'], via: ['read'] })] };
  const { rows } = permissionTable(view, { ...options, baselineOf: () => ({ purposes: ['ログ出力'], evidence: [] }) });
  assert.deepEqual(rows.map((r) => [r.target, r.targetLabel, r.operations]), [['db', undefined, ['読み取り']], [null, 'すべてのリソース', ['ログ出力']]]);
});

test('リソースを含む全リソース許可の行き先を持つ', () => {
  const view = { edges: [edge('allow', 'role', 'db', { via: ['read'] }), edge('allow-broad', 'role', 'all:db', { actions: ['db:Get'], via: ['read'] })] };
  assert.deepEqual(permissionTable(view, options).scopes.db, ['all:db']);
});

test('権限の視点の線を、そのまま行にする（定義済みの権限も落とさない）', () => {
  const relation = (type, from, to, detail) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'resolved', detail, evidence: [] });
  const relations = [
    relation('runs-as', 'fn', 'role', { as: '実行ロール' }),
    relation('grant', 'role', 'preset:Logs', { scope: {}, actions: [], services: [], access: 'service', purposes: ['ログ出力'] }),
    relation('grant', 'role', 'db', { scope: {}, actions: ['db:Get'], services: ['db'], operations: { 'db:Get': 'read' } }),
  ];
  const f = lookup({ resources: [], relations });
  const byId = new Map(relations.map((r) => [r.id, r]));
  const { rows } = permissionTable(buildPermissionView(f, new Set(['db'])), { ...options, relationOf: (id) => byId.get(id) });
  assert.deepEqual(rows.map((r) => [r.target, r.operations]), [['preset:Logs', ['ログ出力']], ['db', ['読み取り']]]);
});

test('書かれたポリシーは名前と場所、中身の入れ物を持つ', () => {
  const evidence = [{ text: 'インライン', address: 'policy.a' }, { text: '中身', address: 'doc.a' }];
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db', { via: ['read'], evidence })] }, { ...options, policyName: () => 'orders' });
  assert.deepEqual(rows[0].policies, [{ name: 'orders', address: 'policy.a', document: 'doc.a' }]);
});

test('定義済みのポリシーは名前と公式の定義を持ち、ロールの定義済みも同じ形にする', () => {
  const details = { managed: { to: 'preset:Reader', detail: { builtin: true } }, role: { detail: { policy: { name: 'roles/viewer', builtin: true } } } };
  const view = { edges: [edge('preset', 'role', 'preset:Reader', { via: ['managed'] }), edge('allow', 'role', 'db', { via: ['role'] })] };
  const { rows } = permissionTable(view, { ...options, relationOf: (id) => details[id], policyUrl: (name) => `https://example.test/${name}` });
  assert.deepEqual(rows.map((r) => r.policies), [[{ name: 'Reader', builtin: true, url: 'https://example.test/Reader' }], [{ name: 'roles/viewer', builtin: true, url: 'https://example.test/roles/viewer' }]]);
});
