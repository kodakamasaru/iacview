import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permissionTable } from './permissionTable.mjs';

const edge = (kind, source, target, extra = {}) => ({ id: `${kind}:${source}->${target}`, kind, source, target, label: '', actions: [], via: [], basis: 'resolved', ...extra });
const kinds = { fn: 'Function', api: 'API', role: 'Role', db: 'Table', 'all:db': '全リソース', 'preset:Full': '管理ポリシー' };
const relations = { read: { detail: { operations: { 'db:Get': 'read', 'db:Put': 'write' } } }, full: { detail: { access: 'all' } } };
const options = { kindOf: (id) => kinds[id] ?? id, relationOf: (id) => relations[id], trustedBy: () => [], serviceOf: () => 'db', baselineOf: () => [] };

test('許可の線は、ロールを使うアクセス元と操作の種類を付けた行になる', () => {
  const view = { edges: [edge('runs-as', 'fn', 'role'), edge('allow', 'role', 'db', { actions: ['db:Get', 'db:Put'], via: ['read'] })] };
  const { rows } = permissionTable(view, options);
  assert.deepEqual(rows.map((r) => [r.sources.map((s) => s.id), r.role, r.target, r.operations]), [[['fn'], 'role', 'db', ['書き込み', '読み取り']]]);
});

test('読めない操作は不明にする', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db', { actions: ['db:Odd'], via: ['read'] })] }, options);
  assert.deepEqual(rows[0].operations, ['不明']);
});

test('使うものが読めないロールは、信頼するサービスをアクセス元にする', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db')] }, { ...options, trustedBy: () => ['pods.eks.amazonaws.com'] });
  assert.deepEqual(rows[0].sources, [{ name: 'pods.eks', kind: 'サービス', icon: 'aws-eks' }]);
});

test('リソース側の許可は、ロールのない行になる', () => {
  const { rows } = permissionTable({ edges: [edge('resource-policy', 'api', 'fn')] }, options);
  assert.deepEqual(rows.map((r) => [r.role, r.sources, r.target]), [[null, [{ id: 'api', kind: 'API' }], 'fn']]);
});

test('全リソース許可になった管理ポリシーは、1 行にまとめる', () => {
  const via = { via: ['full'] };
  const view = { edges: [edge('managed', 'role', 'preset:Full', via), edge('allow-broad', 'role', 'all:db', via), edge('managed', 'role', 'preset:Other', { via: ['other'] })] };
  assert.deepEqual(permissionTable(view, options).rows.map((r) => [r.target, r.operations]), [['all:db', ['すべて']], ['preset:Other', ['不明']]]);
});

test('許可の見つからないロールは「なし」の行に出す', () => {
  const { rows } = permissionTable({ edges: [edge('runs-as', 'fn', 'role')] }, options);
  assert.deepEqual(rows.map((r) => [r.role, r.target, r.operations]), [['role', null, ['なし']]]);
});

test('線にしない基本の実行権限は、用途の行に出す', () => {
  const view = { edges: [edge('runs-as', 'fn', 'role'), edge('allow', 'role', 'db', { actions: ['db:Get'], via: ['read'] })] };
  const { rows } = permissionTable(view, { ...options, baselineOf: () => ['ログ出力'] });
  assert.deepEqual(rows.map((r) => [r.target, r.operations]), [['db', ['読み取り']], [null, ['ログ出力']]]);
});

test('リソースを含む全リソース許可の行き先を持つ', () => {
  const view = { edges: [edge('allow', 'role', 'db', { via: ['read'] }), edge('allow-broad', 'role', 'all:db', { actions: ['db:Get'], via: ['read'] })] };
  assert.deepEqual(permissionTable(view, options).scopes.db, ['all:db']);
});
