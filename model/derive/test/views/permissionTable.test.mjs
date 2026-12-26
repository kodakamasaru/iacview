import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveModel } from '../../model.mjs';
import { fact, factsDocument, relation } from '../../../../test/support/inputs/model.mjs';

const FN = 'aws_lambda_function.fn';
const ROLE = 'aws_iam_role.role';
const DB = 'aws_dynamodb_table.db';
const API = 'aws_apigatewayv2_api.api';
const BUCKET = 'aws_s3_bucket.orders';
const ATTACHMENT = 'aws_iam_role_policy_attachment.a';

const resources = ({ trustedBy = [] } = {}) => [
  fact(FN, 'aws_lambda_function', { service: 'lambda' }),
  fact(ROLE, 'aws_iam_role', { service: 'permission', trustedBy }),
  fact(DB, 'aws_dynamodb_table', { service: 'dynamodb' }),
  fact(API, 'aws_apigatewayv2_api', { service: 'apigateway' }),
  fact(BUCKET, 'aws_s3_bucket', { service: 's3' }),
];
const runsAs = relation('runs-as', FN, ROLE, { as: '実行ロール' });
const grant = (to, detail = {}, evidence = [{ address: ATTACHMENT }]) => relation('grant', ROLE, to, { scope: { targets: 'listed', actions: 'listed' }, actions: [], services: [], ...detail }, evidence);
const broad = (detail) => grant('any:*', { scope: { targets: 'all', actions: 'listed' }, ...detail });
const preset = (name, detail = {}) => grant(`preset:${name}`, { scope: { targets: 'unknown', actions: 'unknown' }, ...detail });
const read = grant(DB, { actions: ['dynamodb:GetItem', 'dynamodb:PutItem'], operations: { 'dynamodb:GetItem': 'read', 'dynamodb:PutItem': 'write' } });

const ATTACHMENT_CONFIG = { [ATTACHMENT]: { type: 'aws_iam_role_policy_attachment', name: 'a', config: [], refs: [] } };

function tableOf(relations, { trustedBy, extra = [], configs = {} } = {}) {
  const unique = relations.map((r, i) => ({ ...r, id: `${r.id}#${i}` }));
  return deriveModel(factsDocument({ resources: [...resources({ trustedBy }), ...extra], relations: unique, configs: { ...ATTACHMENT_CONFIG, ...configs } })).views.permission.table;
}
const rowsOf = (relations, options) => tableOf(relations, options).rows;
const kindOfNode = (id) => deriveModel(factsDocument({ resources: resources() })).nodes.find((n) => n.id === id).kind;

test('許可の線は、ロールを使うアクセス元と操作の種類を付けた行になる', () => {
  const rows = rowsOf([runsAs, read]);
  assert.deepEqual(rows.map((r) => [r.sources.map((s) => s.id), r.role, r.target, r.operations]), [[[FN], ROLE, DB, ['書き込み', '読み取り']]]);
});

test('内容の書かれていない許可は、ロールの種類を読む', () => {
  assert.deepEqual(rowsOf([preset('Reader', { access: 'all', operation: 'read' })])[0].operations, ['読み取り']);
});

test('「読み書き」の許可は 2 つの種類に分ける', () => {
  assert.deepEqual(rowsOf([preset('Editor', { operation: 'read+write' })])[0].operations, ['書き込み', '読み取り']);
});

test('読めない操作は不明にする', () => {
  assert.deepEqual(rowsOf([grant(DB, { actions: ['dynamodb:Odd'] })])[0].operations, ['不明']);
});

test('使うものが読めないロールは、信頼するサービスをアクセス元にする', () => {
  assert.deepEqual(rowsOf([read], { trustedBy: ['pods.eks.amazonaws.com'] })[0].sources, [{ name: 'すべての EKS', kind: 'EKS', icon: 'aws-eks' }]);
});

test('信頼するサービスはサービス名で呼ぶ', () => {
  assert.deepEqual(rowsOf([read], { trustedBy: ['apigateway.amazonaws.com'] })[0].sources.map((s) => s.kind), ['API Gateway']);
});

test('リソース側の許可は、ロールのない行になる', () => {
  const rows = rowsOf([relation('resource-policy', API, FN, { actions: ['lambda:InvokeFunction'], principals: [] })]);
  assert.deepEqual(rows.map((r) => [r.role, r.sources, r.target]), [[null, [{ id: API, kind: kindOfNode(API) }], FN]]);
});

test('全リソース許可になった管理ポリシーは、1 行にまとめる', () => {
  const rows = rowsOf([preset('AmazonDynamoDBFullAccess', { services: ['dynamodb'], access: 'all', known: true }), preset('Other')]);
  assert.deepEqual(rows.map((r) => [r.target, r.operations]).sort(), [['all:dynamodb', ['すべて']], ['preset:Other', ['不明']]]);
});

test('許可の見つからないロールは「なし」の行に出す', () => {
  assert.deepEqual(rowsOf([runsAs]).map((r) => [r.role, r.target, r.operations]), [[ROLE, null, ['なし']]]);
});

test('線にしない基本の実行権限は、用途の行に出す', () => {
  const rows = rowsOf([runsAs, grant(DB, { actions: ['dynamodb:GetItem'], operations: { 'dynamodb:GetItem': 'read' } }), broad({ actions: ['logs:PutLogEvents'] })]);
  assert.deepEqual(rows.map((r) => [r.target, r.targetLabel, r.operations]), [[DB, undefined, ['読み取り']], [null, 'すべてのリソース', ['ログ出力']]]);
});

test('基本の実行権限だけの許可は、用途の行に任せる', () => {
  assert.deepEqual(rowsOf([runsAs, broad({ actions: ['logs:PutLogEvents'] })]).map((r) => r.operations), [['ログ出力']]);
});

test('リソースを含む全リソース許可の行き先を持つ', () => {
  const table = tableOf([read, broad({ actions: ['dynamodb:GetItem'] })]);
  assert.deepEqual(table.scopes[DB], ['all:dynamodb']);
});

test('権限の視点の線を、そのまま行にする（定義済みの権限も落とさない）', () => {
  const rows = rowsOf([runsAs, preset('AWSLambdaBasicExecutionRole', { access: 'service' }), grant(DB, { actions: ['dynamodb:GetItem'], services: ['dynamodb'], operations: { 'dynamodb:GetItem': 'read' } })]);
  assert.deepEqual(rows.map((r) => [r.target, r.operations]), [['preset:AWSLambdaBasicExecutionRole', ['ログ出力']], [DB, ['読み取り']]]);
});

test('書かれたポリシーは名前と場所、中身の入れ物を持つ', () => {
  const evidence = [{ text: 'インライン', address: 'aws_iam_role_policy.a' }, { text: '中身', address: 'data.aws_iam_policy_document.a' }];
  const configs = { 'aws_iam_role_policy.a': { type: 'aws_iam_role_policy', name: 'orders', config: [], refs: [] } };
  const rows = rowsOf([grant(DB, { actions: ['dynamodb:GetItem'] }, evidence)], { configs });
  assert.deepEqual(rows[0].policies, [{ name: 'orders', address: 'aws_iam_role_policy.a', document: 'data.aws_iam_policy_document.a' }]);
});

test('定義済みのポリシーは名前と公式の定義を持ち、ロールの定義済みも同じ形にする', () => {
  const url = (name) => `https://docs.aws.amazon.com/aws-managed-policy/latest/reference/${name}.html`;
  const rows = rowsOf([preset('ReadOnlyAccess', { builtin: true }), grant(DB, { actions: ['dynamodb:GetItem'], policy: { name: 'AmazonDynamoDBReadOnlyAccess', builtin: true } })]);
  assert.deepEqual(rows.map((r) => r.policies), [[{ name: 'ReadOnlyAccess', builtin: true, url: url('ReadOnlyAccess') }], [{ name: 'AmazonDynamoDBReadOnlyAccess', builtin: true, url: url('AmazonDynamoDBReadOnlyAccess') }]]);
});

test('同じ対象に 2 つのポリシーがあれば、どちらも列に出し、それぞれの中身を指す', () => {
  const written = (n) => grant(DB, { actions: ['dynamodb:GetItem'] }, [{ address: `aws_iam_role_policy.p${n}` }, { address: `data.aws_iam_policy_document.p${n}` }]);
  const rows = rowsOf([written(1), written(2)]);
  assert.deepEqual(rows[0].policies.map((p) => [p.address, p.document]), [['aws_iam_role_policy.p1', 'data.aws_iam_policy_document.p1'], ['aws_iam_role_policy.p2', 'data.aws_iam_policy_document.p2']]);
});

test('範囲の読めない許可も、範囲不明への行にして「なし」にしない', () => {
  const notAction = rowsOf([runsAs, broad({ scope: { targets: 'all', actions: 'unknown' } })]);
  assert.deepEqual(notAction.map((r) => [r.target, r.targetLabel, r.operations, r.opaque]), [['unknown-in:*', 'すべてのリソース', ['不明'], true]]);
  const external = rowsOf([runsAs, grant('external:arn:other', { scope: { targets: 'pattern', actions: 'all' }, actions: ['s3:*'], operations: { 's3:*': 'all' } })]);
  assert.deepEqual(external.map((r) => [r.targetLabel, r.outside, r.operations]), [['arn:other', true, ['すべて']]]);
  const unread = rowsOf([runsAs, grant('any:*', { scope: { targets: 'unknown', actions: 'listed' }, actions: ['s3:DeleteObject'], operations: { 's3:DeleteObject': 'write' } })]);
  assert.deepEqual(unread.map((r) => [r.targetLabel, r.opaque, r.operations]), [['不明', true, ['書き込み']]]);
});

test('sts:AssumeRole や ec2:* は、基本の実行権限として隠さない', () => {
  for (const action of ['sts:AssumeRole', 'ec2:*', 'ec2:TerminateInstances', 'logs:DeleteLogGroup']) {
    const rows = rowsOf([runsAs, broad({ actions: [action] })]);
    assert.equal(rows.length, 1, action);
    assert.notDeepEqual(rows[0].operations, ['なし'], action);
  }
});

test('使うものがあっても、信頼する別の相手を操作者に出す。同じサービスの相手は重ねない', () => {
  const rows = rowsOf([runsAs, read], { trustedBy: ['lambda.amazonaws.com', 'arn:aws:iam::999988887777:root'] });
  assert.deepEqual(rows[0].sources.map((s) => s.id ?? s.name), [FN, '999988887777']);
});

test('信頼の相手を読み違えない', () => {
  const sourceOf = (name) => rowsOf([read], { trustedBy: [name] })[0].sources[0];
  assert.deepEqual([sourceOf('*').name, sourceOf('*').kind], ['すべての相手', 'すべての相手']);
  assert.deepEqual([sourceOf('arn:aws:iam::123456789012:role/deployer').name, sourceOf('arn:aws:iam::123456789012:role/deployer').kind], ['deployer（123456789012）', 'ロール']);
  assert.equal(sourceOf('apigateway.amazonaws.com').service, undefined);
});

test('使う相手を持たない主体（ユーザーなど）は、自分が操作者になる', () => {
  const user = 'aws_iam_user.user';
  const rows = rowsOf([relation('grant', user, DB, { scope: { targets: 'listed', actions: 'listed' }, actions: ['dynamodb:GetItem'], services: [] })], { extra: [fact(user, 'aws_iam_user', { service: 'permission' })] });
  assert.deepEqual(rows[0].sources.map((s) => s.id), [user]);
});

test('全リソースの許可は、個別の線の無いリソースも行き先にする。範囲の読めない許可はどのリソースにも届くかもしれない', () => {
  assert.deepEqual(tableOf([broad({ actions: ['*'] })]).scopes[BUCKET], ['all:*']);
  const table = tableOf([preset('Odd')]);
  assert.equal(table.rows[0].opaque, true);
  assert.ok(table.resources.includes(BUCKET));
});

test('サービス全体への線になった許可は、範囲不明にしない', () => {
  const rows = rowsOf([preset('AmazonEC2ContainerRegistryReadOnly', { services: ['ecr'], access: 'read', known: true })]);
  assert.deepEqual(rows.map((r) => [r.target, r.opaque]), [['all:ecr', undefined]]);
});

test('NotAction の許可は、除く操作を許可内容に出し、どのリソースの項目からも引ける', () => {
  const [row] = rowsOf([broad({ scope: { targets: 'all', actions: 'unknown' }, excludedActions: ['iam:*'] })]);
  assert.deepEqual(row.operations, ['iam:* 以外']);
  assert.equal(row.opaque, true);
});

test('NotResource の許可は、除く対象の名前を持つ。バケットと中身を両方書いても 1 回', () => {
  const excludedTargets = [{ value: 'arn:orders', targets: [BUCKET] }, { value: 'arn:orders/*', targets: [BUCKET] }, { value: 'arn:other', targets: [] }];
  const rows = rowsOf([broad({ actions: ['s3:*'], operations: { 's3:*': 'all' }, excludedTargets })]);
  assert.deepEqual(rows[0].except, ['orders', 'arn:other']);
});

test('別の許可と合流した線では、すべての許可が除く対象だけを「以外」にする', () => {
  const rows = rowsOf([broad({ actions: ['s3:GetObject'] }), broad({ actions: ['s3:GetObject'], excludedTargets: [{ value: 'arn:sec', targets: [BUCKET] }] })]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].except, undefined);
});

test('別の許可と合流した NotAction は、書かれた操作も消さない', () => {
  const rows = rowsOf([grant(DB, { actions: ['dynamodb:*'], operations: { 'dynamodb:*': 'all' } }), grant(DB, { excludedActions: ['dynamodb:DeleteItem'] })]);
  assert.deepEqual(rows[0].operations, ['すべて', 'dynamodb:DeleteItem 以外']);
});

test('Deny は許可の関係に添えられたものを呼ぶ', () => {
  const deny = (extra) => ({ to: 'any:*', actions: ['s3:DeleteObject'], excludedActions: [], ...extra });
  const label = (d) => rowsOf([grant(DB, { actions: ['dynamodb:GetItem'], denies: [d] })])[0].denies;
  assert.deepEqual(label(deny({})), ['拒否 s3:DeleteObject すべてのリソース']);
  assert.deepEqual(label(deny({ conditional: true })), ['条件付きの拒否 s3:DeleteObject すべてのリソース']);
  assert.deepEqual(label(deny({ partial: true, to: BUCKET })), ['一部の相手への拒否 s3:DeleteObject orders']);
  assert.deepEqual(label(deny({ excludedTargets: [{ value: 'arn:b', targets: [BUCKET] }] })), ['拒否 s3:DeleteObject orders 以外']);
  assert.deepEqual(label(deny({ actions: [], excludedActions: ['iam:*'] })), ['拒否 iam:* 以外 すべてのリソース']);
  assert.deepEqual(label(deny({ unread: true })), ['内容不明の拒否']);
});

test('条件付きの許可は、そのことを行に持つ', () => {
  const rows = rowsOf([relation('resource-policy', 'principal:*', DB, { actions: ['dynamodb:GetItem'], principals: ['*'], conditional: true })]);
  assert.equal(rows[0].qualifier, '条件付き');
});
