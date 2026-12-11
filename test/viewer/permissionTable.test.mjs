import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axisGroups, itemDiff, mergedDiff, permissionGraph, realNodeId, rowsOf, sharedColumns, tableLines } from '../../viewer/src/permissionTable.js';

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

test('まとめた行の差分は、全部同じならその状態、混ざれば変更', () => {
  const rows = [row('1', 'r', 'a', ['読み取り']), row('2', 'r', 'b', ['読み取り']), row('3', 'r', 'c', ['書き込み'])];
  const status = { 1: 'added', 2: 'removed', 3: 'added' };
  assert.deepEqual(tableLines(rows, 'role', 'r', (id) => status[id]).map((l) => l.diff), ['changed', 'added']);
});

test('全行で同じになるリソースとロールは、列から外す', () => {
  const lines = tableLines(rowsOf(model, 'role', 'r'), 'role', 'r');
  assert.deepEqual(sharedColumns(lines, 'role'), ['source', 'policy']);
  const mixed = tableLines(rowsOf(model, 'target', 't'), 'target', 't');
  assert.ok(!sharedColumns(mixed, 'target').includes('source'));
});

test('同じポリシーでも、行ごとに違えば列に残す', () => {
  const lines = [{ sources: [], role: 'r', policies: [{ name: 'a' }] }, { sources: [], role: 'r', policies: [{ name: 'b' }] }];
  assert.deepEqual(sharedColumns(lines, 'role'), ['source']);
});

test('操作対象をリソースで言えない行は、呼び方を持つ', () => {
  const base = row('b', 'r', null, ['ログ出力'], 'fn', { serviceOperation: true, targetLabel: 'すべてのリソース', targetKind: null });
  const [line] = tableLines([base], 'role', 'r');
  assert.deepEqual([line.targets, line.targetLabel], [[], 'すべてのリソース']);
});

test('ロールで選ぶと、ロールの枠の中にリソースを置き、枠から許可先へ線を引く', () => {
  const { view } = permissionGraph(model, rowsOf(model, 'role', 'r'), 'role', 'r');
  assert.equal(view.parents.fn, 'r');
  assert.deepEqual(view.edges.map((e) => [e.source, e.target, e.label]), [['r', 't', '読み取り'], ['r', 'u', '読み取り']]);
});

test('リソースで選ぶと、ロールを通さず、そのリソースから線を引く', () => {
  const { view } = permissionGraph(model, rowsOf(model, 'source', 'fn'), 'source', 'fn');
  assert.deepEqual(view.parents, {});
  assert.deepEqual(view.edges.map((e) => [e.source, e.target]), [['fn', 't'], ['fn', 'u']]);
  assert.ok(!view.nodes.includes('r'));
});

test('全リソース許可の線は、選んだリソースへ直接つなぐ', () => {
  const { view } = permissionGraph(model, rowsOf(model, 'target', 't'), 'target', 't');
  assert.deepEqual(view.edges.map((e) => [e.source, e.target]), [['r', 't'], ['x', 't']]);
  assert.ok(!view.nodes.includes('all:db'));
});

test('同じリソースが複数のロールを使うときは、それぞれの枠に写しを置く', () => {
  const twoRoles = structuredClone(model);
  twoRoles.views.permission.table.rows = [row('g', 'r', 't', ['読み取り']), row('w', 'x', 't', ['書き込み'])];
  const { view, nodes } = permissionGraph(twoRoles, rowsOf(twoRoles, 'target', 't'), 'target', 't');
  const copy = nodes.find((n) => view.parents[n.id] === 'x');
  assert.equal(realNodeId(copy.id), 'fn');
  assert.equal(view.parents.fn, 'r');
});

test('リソース名だけの相手は、図のノードを足す', () => {
  const named = structuredClone(model);
  named.views.permission.table.rows = [row('g', 'r', 't', ['読み取り'], 'fn', { sources: [{ name: 'すべての EKS', kind: 'EKS', icon: 'aws-eks' }] })];
  const { nodes, view } = permissionGraph(named, rowsOf(named, 'source', 'すべての EKS'), 'source', 'すべての EKS');
  assert.equal(nodes[0].kind, 'EKS');
  assert.deepEqual(view.edges.map((e) => e.source), [nodes[0].id]);
});

test('図に無い相手への許可は、操作対象の項目になる', () => {
  const rows = [{ ...row('e', 'r', null, ['すべて'], 'fn', { targetKind: null }), outside: true, targetLabel: 'arn:other' }];
  const m = { ...model, views: { permission: { ...model.views.permission, table: { rows, scopes: {} } } } };
  assert.deepEqual(axisGroups(m, 'target', '').flatMap((g) => g.items.map((i) => i.key)), ['arn:other']);
  assert.deepEqual(rowsOf(m, 'target', 'arn:other').map((r) => r.id), ['e']);
});

test('全リソースの許可しかないリソースも、操作対象の項目になる', () => {
  const rows = [row('w', 'r', 'all:*', ['すべて'])];
  const m = { ...model, views: { permission: { ...model.views.permission, table: { rows, scopes: { u: ['all:*'], 'preset:Odd': ['all:*'] }, resources: ['u'] } } } };
  const keys = axisGroups(m, 'target', '').flatMap((g) => g.items.map((i) => i.key));
  assert.ok(keys.includes('u'));
  assert.ok(!keys.includes('preset:Odd'), '定義済みの権限はリソースではない');
  assert.deepEqual(rowsOf(m, 'target', 'u').map((r) => r.id), ['w']);
});

test('範囲の読めない許可は、どのリソースの行にも出す', () => {
  const rows = [row('o', 'r', 'preset:Odd', ['不明'], 'fn', { opaque: true })];
  const m = { ...model, views: { permission: { ...model.views.permission, table: { rows, scopes: {}, resources: ['u'] } } } };
  assert.ok(axisGroups(m, 'target', '').flatMap((g) => g.items).some((i) => i.key === 'u'));
  assert.deepEqual(rowsOf(m, 'target', 'u').map((r) => r.id), ['o']);
});

test('確定と推定が混ざる行は、推定にする。操作の種類の推定も推定', () => {
  const lines = tableLines([row('a', 'r', 't', ['読み取り'], 'fn', { basis: 'resolved' }), row('b', 'r', 'u', ['読み取り'], 'fn', { basis: 'inferred' })], 'role', 'r');
  assert.equal(lines[0].inferred, true);
  assert.equal(tableLines([row('a', 'r', 't', ['読み取り'], 'fn', { basis: 'resolved', operationsInferred: true })], 'role', 'r')[0].inferred, true);
});

test('写しの ID は、:: を含むアドレスも元に戻せる', () => {
  const m = { nodes: [{ id: 'urn::fn', name: 'fn', kind: 'Function' }, { id: 'r', name: 'r', kind: 'Role' }], views: { permission: { edges: [{ id: 'g', kind: 'allow', source: 'r', target: 'urn::fn' }], table: { rows: [], scopes: {} } } } };
  const rows = [{ id: 'g', role: 'r', sources: [{ id: 'urn::fn', kind: 'Function' }], target: 'urn::fn', operations: [] }];
  const copy = permissionGraph(m, rows, 'role', 'r').nodes[0];
  assert.equal(realNodeId(copy.id), 'urn::fn');
});

test('範囲の読めない許可は、図の外の相手や定義済みの権限の項目には出さない', () => {
  const rows = [row('o', 'r', 'preset:Odd', ['不明'], 'fn', { opaque: true }), { ...row('e', 'r', null, ['すべて'], 'fn', { targetKind: null }), outside: true, targetLabel: 'arn:other' }];
  const m = { ...model, views: { permission: { ...model.views.permission, table: { rows, scopes: {}, resources: ['u'] } } } };
  assert.deepEqual(rowsOf(m, 'target', 'arn:other').map((r) => r.id), ['e']);
});

test('除く対象の項目でも行は隠さない。バケットと中身のように一部だけのことがある', () => {
  const rows = [row('w', 'r', 'all:db', ['すべて'], 'fn', { except: ['items'] })];
  const m = { ...model, views: { permission: { ...model.views.permission, table: { rows, scopes: { t: ['all:db'] }, resources: ['t'] } } } };
  assert.deepEqual(rowsOf(m, 'target', 't').map((r) => r.id), ['w']);
  assert.deepEqual(tableLines(rows, 'role', 'r')[0].except, ['items']);
});

test('条件付きの行は、呼び方を保つ', () => {
  assert.equal(tableLines([row('w', 'r', 't', ['読み取り'], 'fn', { qualifier: '条件付き' })], 'role', 'r')[0].qualifier, '条件付き');
});

test('項目の差分の状態: 変わった行だけを見て、種類が混ざれば変更', () => {
  const rows = [row('p', 'r', 't', ['read']), row('q', 'r', 'u', ['read'])];
  const diffModel = { ...model, views: { ...model.views, permission: { ...model.views.permission, table: { ...model.views.permission.table, rows } } } };
  const statuses = (map) => (id) => map[id];
  assert.equal(itemDiff(diffModel, 'role', 'r', statuses({ p: 'unchanged', q: 'unchanged' })), undefined);
  assert.equal(itemDiff(diffModel, 'role', 'r', statuses({ p: 'unchanged', q: 'added' })), 'added');
  assert.equal(itemDiff(diffModel, 'role', 'r', statuses({ p: 'removed', q: 'added' })), 'changed');
  assert.equal(mergedDiff([undefined, 'added']), 'added');
});

test('権限の持ち主が操作者のときは、枠を自分の親にしない', () => {
  const rows = [row('g', 'u', 't', ['読み取り'], 'u')];
  const owner = { ...model, views: { permission: { ...model.views.permission, edges: [{ id: 'g', kind: 'allow', source: 'u', target: 't' }], table: { rows, scopes: {} } } } };
  const { view } = permissionGraph(owner, rows, 'role', 'u');
  assert.equal(view.parents.u, undefined);
  assert.ok(view.nodes.includes('u'));
});
