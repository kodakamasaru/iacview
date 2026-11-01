import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axisGroups, permissionRange, reachedDirectly, rowsOf, tableLines } from './permissionTable.js';

const row = (id, role, target, operations, source = 'fn', extra = {}) => ({ id, role, sources: [{ id: source, kind: 'Function' }], target, targetKind: 'Table', operations, actions: ['db:Get'], basis: 'resolved', ...extra });
const model = {
  nodes: [{ id: 'fn', name: 'orders', kind: 'Function' }, { id: 'r', name: 'order-role', kind: 'Role' }, { id: 't', name: 'items', kind: 'Table' }, { id: 'u', name: 'users', kind: 'Table' }],
  views: {
    permission: {
      nodes: ['fn', 'r', 't', 'u', 'x', 'all:db'],
      edges: [{ id: 'a', kind: 'runs-as', source: 'fn', target: 'r' }, { id: 'g', kind: 'allow', source: 'r', target: 't' }, { id: 'h', kind: 'allow', source: 'r', target: 'u' }, { id: 'w', kind: 'allow-broad', source: 'x', target: 'all:db' }, { id: 'b', kind: 'managed', source: 'r', target: 'preset:B' }],
      table: {
        rows: [row('g', 'r', 't', ['読み取り']), row('h', 'r', 'u', ['読み取り']), row('w', 'x', 'all:db', ['書き込み'], 'other', { targetKind: '全リソース' }), row('b', 'r', 'preset:B', ['ログ出力'], 'fn', { serviceOperation: true, targetKind: '管理ポリシー' })],
        scopes: { t: ['all:db'] },
      },
    },
  },
};

test('軸ごとに項目を種類でまとめる', () => {
  assert.deepEqual(axisGroups(model, 'target', '').find((g) => g.group === 'Table').items.map((i) => i.name), ['items', 'users']);
  assert.ok(!axisGroups(model, 'target', '').flatMap((g) => g.items).some((i) => i.key === 'preset:B'), '用途の分かるポリシーは許可先に出さない');
});

test('どの軸でも、関係する行の文字で引ける', () => {
  assert.deepEqual(axisGroups(model, 'source', 'items').flatMap((g) => g.items.map((i) => i.key)), ['fn']);
  assert.deepEqual(axisGroups(model, 'source', '書き込み').flatMap((g) => g.items.map((i) => i.key)), ['other']);
});

test('許可先で選ぶと、そのリソースを含む全リソース許可も行に入る', () => {
  assert.deepEqual(rowsOf(model, 'target', 't').map((r) => r.id), ['g', 'w']);
});

test('ロールで選ぶ', () => {
  assert.deepEqual(rowsOf(model, 'role', 'r').map((r) => r.id), ['g', 'h', 'b']);
});

test('同じロールで同じ許可内容の相手は 1 行にまとめ、用途の分かるポリシーは許可内容だけの行にする', () => {
  const lines = tableLines(rowsOf(model, 'source', 'fn'), 'source', 'fn');
  assert.deepEqual(lines.map((l) => [l.targets, l.operations]), [[['t', 'u'], ['読み取り']], [[], ['ログ出力']]]);
});

test('ロールの一覧はロールだけで、塊に分けない', () => {
  const noRole = structuredClone(model);
  noRole.views.permission.table.rows.push(row('d', null, 't', ['実行'], 'api'));
  assert.deepEqual(axisGroups(noRole, 'role', '').map((g) => [g.group, g.items.map((i) => i.key)]), [[null, ['r', 'x']]]);
});

test('使うものが読めないロールの空欄は、リソースの一覧に出さない', () => {
  const unresolved = structuredClone(model);
  unresolved.views.permission.table.rows.push(row('n', 'r', 't', ['読み取り'], 'fn', { sources: [] }));
  assert.ok(!axisGroups(unresolved, 'source', '').flatMap((g) => g.items).some((i) => i.key === '不明'));
});

test('リソースで選ぶと、同じロールを使う別のリソースは出さない', () => {
  const shared = structuredClone(model);
  shared.views.permission.edges.push({ id: 'c', kind: 'runs-as', source: 'sibling', target: 'r' });
  const rows = rowsOf(shared, 'source', 'fn');
  assert.ok(!permissionRange(shared, rows, 'source', 'fn').nodes.includes('sibling'));
  assert.ok(permissionRange(shared, rowsOf(shared, 'role', 'r'), 'role', 'r').nodes.includes('sibling'));
});

test('全リソース許可の線は、選んだリソースへ直接つなぐ', () => {
  const elements = [
    { group: 'nodes', data: { id: 't' } },
    { group: 'nodes', data: { id: 'x' } },
    { group: 'nodes', data: { id: 'all:db' } },
    { group: 'edges', data: { id: 'e', source: 'x', target: 'all:db', edgeIds: ['w'] } },
  ];
  const result = reachedDirectly(elements, model, 'target', 't');
  assert.deepEqual(result.filter((e) => e.group === 'nodes').map((e) => e.data.id), ['t', 'x']);
  assert.deepEqual(result.filter((e) => e.group === 'edges').map((e) => [e.data.source, e.data.target]), [['x', 't']]);
});
