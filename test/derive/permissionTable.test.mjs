import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permissionTable } from '../../model/derive/permissionTable.mjs';
import { buildPermissionView } from '../../model/derive/permission.mjs';
import { lookup } from '../../model/facts/lookup.mjs';

const edge = (kind, source, target, extra = {}) => ({ id: `${kind}:${source}->${target}`, kind, source, target, label: '', actions: [], via: [], evidence: [], basis: 'resolved', ...extra });
const kinds = { fn: 'Function', api: 'API', role: 'Role', db: 'Table', 'all:db': '全リソース', 'preset:Full': '管理ポリシー' };
const relations = { read: { detail: { operations: { 'db:Get': 'read', 'db:Put': 'write' } } }, full: { detail: { access: 'all' } } };
const options = { kindOf: (id) => kinds[id] ?? id, relationOf: (id) => relations[id], trustedBy: () => [], typeOf: () => 'aws_iam_role', serviceOf: () => 'db', baselineOf: () => ({ purposes: [], via: [] }) };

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
  const { rows } = permissionTable(view, { ...options, baselineOf: () => ({ purposes: ['ログ出力'], via: [] }) });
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
    relation('grant', 'role', 'preset:Logs', { scope: {}, actions: [], services: [], access: 'service' }),
    relation('grant', 'role', 'db', { scope: {}, actions: ['db:Get'], services: ['db'], operations: { 'db:Get': 'read' } }),
  ];
  const f = lookup({ resources: [], relations });
  const byId = new Map(relations.map((r) => [r.id, r]));
  const { rows } = permissionTable(buildPermissionView(f, new Set(['db'])), { ...options, relationOf: (id) => byId.get(id), purposesOf: () => ['ログ出力'] });
  assert.deepEqual(rows.map((r) => [r.target, r.operations]), [['preset:Logs', ['ログ出力']], ['db', ['読み取り']]]);
});

test('書かれたポリシーは名前と場所、中身の入れ物を持つ', () => {
  const evidence = [{ text: 'インライン', address: 'policy.a' }, { text: '中身', address: 'doc.a' }];
  const relationOf = () => ({ detail: {}, evidence });
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db', { via: ['read'] })] }, { ...options, relationOf, policyName: () => 'orders' });
  assert.deepEqual(rows[0].policies, [{ name: 'orders', address: 'policy.a', document: 'doc.a' }]);
});

test('定義済みのポリシーは名前と公式の定義を持ち、ロールの定義済みも同じ形にする', () => {
  const details = { managed: { to: 'preset:Reader', detail: { builtin: true } }, role: { detail: { policy: { name: 'roles/viewer', builtin: true } } } };
  const view = { edges: [edge('preset', 'role', 'preset:Reader', { via: ['managed'] }), edge('allow', 'role', 'db', { via: ['role'] })] };
  const { rows } = permissionTable(view, { ...options, relationOf: (id) => details[id], policyUrl: (name) => `https://example.test/${name}` });
  assert.deepEqual(rows.map((r) => r.policies), [[{ name: 'Reader', builtin: true, url: 'https://example.test/Reader' }], [{ name: 'roles/viewer', builtin: true, url: 'https://example.test/roles/viewer' }]]);
});

test('同じ対象に 2 つのポリシーがあれば、どちらも列に出し、それぞれの中身を指す', () => {
  const byId = { p1: { detail: {}, evidence: [{ address: 'policy.1' }, { address: 'doc.1' }] }, p2: { detail: {}, evidence: [{ address: 'policy.2' }, { address: 'doc.2' }] } };
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db', { via: ['p1', 'p2'] })] }, { ...options, relationOf: (id) => byId[id], policyName: (a) => a });
  assert.deepEqual(rows[0].policies.map((p) => [p.address, p.document]), [['policy.1', 'doc.1'], ['policy.2', 'doc.2']]);
});

const grant = (id, to, detail) => ({ id, from: 'role', to, basis: 'resolved', detail: { actions: [], ...detail }, evidence: [] });

function hiddenRows(relation, extra = {}) {
  const view = { edges: [edge('runs-as', 'fn', 'role')] };
  return permissionTable(view, { ...options, relationOf: () => relation, grants: [relation], ...extra }).rows;
}

test('線にならない許可があるロールを「なし」にしない', () => {
  const notAction = hiddenRows(grant('g', 'any:*', { scope: { targets: 'all', actions: 'unknown' } }));
  assert.deepEqual(notAction.map((r) => [r.target, r.targetLabel, r.operations]), [[null, 'すべてのリソース', ['不明']]]);
  const external = hiddenRows(grant('g', 'external:arn:other', { scope: { targets: 'pattern', actions: 'all' }, actions: ['s3:*'], operations: { 's3:*': 'all' } }));
  assert.deepEqual(external.map((r) => [r.targetLabel, r.outside, r.operations]), [['arn:other', true, ['すべて']]]);
  const unread = hiddenRows(grant('g', 'any:*', { scope: { targets: 'unknown', actions: 'listed' }, actions: ['s3:DeleteObject'], operations: { 's3:DeleteObject': 'write' } }));
  assert.deepEqual(unread.map((r) => [r.targetLabel, r.opaque, r.operations]), [['不明', true, ['書き込み']]]);
});

test('基本の実行権限だけの許可は、用途の行に任せる', () => {
  const rows = hiddenRows(grant('g', 'any:*', { scope: { targets: 'all', actions: 'listed' }, actions: ['logs:PutLogEvents'] }), { baselineOf: () => ({ purposes: ['ログ出力'], via: ['g'] }) });
  assert.deepEqual(rows.map((r) => r.operations), [['ログ出力']]);
});

test('sts:AssumeRole や ec2:* は、基本の実行権限として隠さない', () => {
  for (const action of ['sts:AssumeRole', 'ec2:*', 'ec2:TerminateInstances', 'logs:DeleteLogGroup']) {
    const rows = hiddenRows(grant('g', 'any:*', { scope: { targets: 'all', actions: 'listed' }, actions: [action] }));
    assert.equal(rows.length, 1, action);
    assert.notDeepEqual(rows[0].operations, ['なし'], action);
  }
});

test('使うものがあっても、信頼する別の相手を操作者に出す。同じサービスの相手は重ねない', () => {
  const view = { edges: [edge('runs-as', 'fn', 'role'), edge('allow', 'role', 'db', { via: ['read'] })] };
  const { rows } = permissionTable(view, { ...options, serviceOf: () => 'lambda', trustedBy: () => ['lambda.amazonaws.com', 'arn:aws:iam::999988887777:root'] });
  assert.deepEqual(rows[0].sources.map((s) => s.id ?? s.name), ['fn', '999988887777']);
});

test('信頼の相手を読み違えない', () => {
  const sources = (name) => permissionTable({ edges: [edge('allow', 'role', 'db')] }, { ...options, trustedBy: () => [name] }).rows[0].sources[0];
  assert.deepEqual([sources('*').name, sources('*').kind], ['すべての相手', 'すべての相手']);
  assert.deepEqual([sources('arn:aws:iam::123456789012:role/deployer').name, sources('arn:aws:iam::123456789012:role/deployer').kind], ['deployer（123456789012）', 'ロール']);
  assert.equal(sources('apigateway.amazonaws.com').service, undefined);
});

test('使う相手を持たない主体（ユーザーなど）は、自分が操作者になる', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'user', 'db')] }, { ...options, assumable: () => false });
  assert.deepEqual(rows[0].sources, [{ id: 'user', kind: 'user' }]);
});

test('「読み書き」の許可は 2 つの種類に分ける', () => {
  const { rows } = permissionTable({ edges: [edge('allow', 'role', 'db', { via: ['editor'] })] }, { ...options, relationOf: () => ({ detail: { operation: 'read+write' } }) });
  assert.deepEqual(rows[0].operations, ['書き込み', '読み取り']);
});

test('全リソースの許可は、個別の線の無いリソースも行き先にする。範囲の読めない許可はどのリソースにも届くかもしれない', () => {
  const view = { edges: [edge('allow-broad', 'role', 'all:*', { actions: ['*'], via: ['read'] })] };
  assert.deepEqual(permissionTable(view, { ...options, resourceIds: ['bucket'] }).scopes.bucket, ['all:*']);
  const relation = { detail: { scope: { targets: 'unknown' } } };
  const table = permissionTable({ edges: [edge('preset', 'role', 'preset:Odd', { via: ['odd'] })] }, { ...options, relationOf: () => relation, resourceIds: ['bucket'] });
  assert.deepEqual([table.rows[0].opaque, table.resources], [true, ['bucket']]);
});

test('サービス全体への線になった許可は、範囲不明にしない', () => {
  const relation = { detail: { scope: { targets: 'unknown' }, services: ['ecr'] } };
  const table = permissionTable({ edges: [edge('allow-broad', 'role', 'all:ecr', { via: ['managed'] })] }, { ...options, relationOf: () => relation, resourceIds: ['repo'] });
  assert.equal(table.rows[0].opaque, undefined);
});

test('NotAction の許可は、除く操作を許可内容に出す', () => {
  const rows = hiddenRows(grant('g', 'any:*', { scope: { targets: 'all', actions: 'unknown' }, excludedActions: ['iam:*'] }));
  assert.deepEqual(rows[0].operations, ['iam:* 以外']);
});

test('NotResource の許可は、除く対象の名前を持つ。バケットと中身を両方書いても 1 回', () => {
  const relation = { detail: { actions: ['s3:*'], operations: { 's3:*': 'all' }, excludedTargets: [{ value: 'arn:orders', targets: ['bucket.orders'] }, { value: 'arn:orders/*', targets: ['bucket.orders'] }, { value: 'arn:other', targets: [] }] } };
  const view = { edges: [edge('allow-broad', 'role', 'all:s3', { actions: ['s3:*'], via: ['g'] })] };
  const { rows } = permissionTable(view, { ...options, relationOf: () => relation, nameOf: (id) => id.split('.').at(-1) });
  assert.deepEqual(rows[0].except, ['orders', 'arn:other']);
});

test('別の許可と合流した線では、すべての許可が除く対象だけを「以外」にする', () => {
  const byId = { wide: { detail: { operations: {} } }, except: { detail: { operations: {}, excludedTargets: [{ value: 'arn:sec', targets: ['sec'] }] } } };
  const view = { edges: [edge('allow-broad', 'role', 'all:s3', { actions: ['s3:GetObject'], via: ['wide', 'except'] })] };
  assert.equal(permissionTable(view, { ...options, relationOf: (id) => byId[id] }).rows[0].except, undefined);
});

test('別の許可と合流した NotAction は、書かれた操作も消さない', () => {
  const byId = { all: { detail: { operations: { 's3:*': 'all' } } }, not: { detail: { excludedActions: ['s3:DeleteObject'] } } };
  const view = { edges: [edge('allow', 'role', 'db', { actions: ['s3:*'], via: ['all', 'not'] })] };
  assert.deepEqual(permissionTable(view, { ...options, relationOf: (id) => byId[id] }).rows[0].operations, ['すべて', 's3:DeleteObject 以外']);
});

test('NotAction の全リソースの許可は、どのリソースの項目からも引ける', () => {
  const rows = hiddenRows(grant('g', 'any:*', { scope: { targets: 'all', actions: 'unknown' }, excludedActions: ['iam:*'] }));
  assert.equal(rows[0].opaque, true);
});

test('Deny は許可の関係に添えられたものを呼ぶ', () => {
  const deny = (extra) => ({ to: 'any:*', actions: ['s3:DeleteObject'], excludedActions: [], ...extra });
  const label = (d) => permissionTable({ edges: [edge('allow', 'role', 'db', { via: ['g'] })] }, { ...options, relationOf: () => ({ detail: { denies: [d] } }), nameOf: (id) => id.split('.').at(-1) }).rows[0].denies;
  assert.deepEqual(label(deny({})), ['拒否 s3:DeleteObject すべてのリソース']);
  assert.deepEqual(label(deny({ conditional: true })), ['条件付きの拒否 s3:DeleteObject すべてのリソース']);
  assert.deepEqual(label(deny({ partial: true, to: 'bucket.b' })), ['一部の相手への拒否 s3:DeleteObject b']);
  assert.deepEqual(label(deny({ excludedTargets: [{ value: 'arn:b', targets: ['bucket.b'] }] })), ['拒否 s3:DeleteObject b 以外']);
  assert.deepEqual(label(deny({ actions: [], excludedActions: ['iam:*'] })), ['拒否 iam:* 以外 すべてのリソース']);
  assert.deepEqual(label(deny({ unread: true })), ['内容不明の拒否']);
});

test('条件付きの許可は、そのことを行に持つ', () => {
  const { rows } = permissionTable({ edges: [edge('resource-policy', 'principal:*', 'topic', { via: ['p'] })] }, { ...options, relationOf: () => ({ detail: { conditional: true } }) });
  assert.equal(rows[0].qualifier, '条件付き');
});
