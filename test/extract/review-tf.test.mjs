import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reference, toPlan } from '../../model/extract/iac/intermediate.mjs';
import { readStack } from '../../model/extract/iac/load.mjs';
import { factsOf, factsOfPath } from '../support/input.mjs';
import { factsWithSource } from '../support/terraform.mjs';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const stackFacts = factsOfPath;
const tf2 = stackFacts(`${FIXTURES}review/fix2-tf/tf2/plan.json`, `${FIXTURES}review/fix2-tf/tf2`);
const grants = (facts) => facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.from} ${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();
const exposureOf = (facts, id) => facts.resources.find((r) => r.id === id).exposure;

const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const handFacts = (resources, files = {}) => factsWithSource(toPlan({ resources }), files);

const localsBlock = (locals) => `locals {\n${Object.entries(locals).map(([name, text]) => `  ${name} = ${text}`).join('\n')}\n}\n`;

function policyFacts(statements, locals) {
  const code = ['resource "aws_iam_role_policy" "p" {', '  policy = jsonencode({ Statement = [', ...statements, '  ] })', '}', ''].join('\n');
  const policy = { type: 'aws_iam_role_policy', name: 'p', unknown: { policy: true }, expressions: { role: reference('aws_iam_role.r'), policy: reference('aws_s3_bucket.b.arn') } };
  return handFacts([role, bucket, policy], { 'main.tf': `${code}${locals ? localsBlock(locals) : ''}` });
}

test('terraform の plan: 未確定の JSON の Action = "*" と Action = var.x の文を残す', () => {
  assert.deepEqual(grants(tf2), [
    'aws_iam_role.r1 any:* all/all',
    'aws_iam_role.r1 aws_s3_bucket.b pattern/listed',
    'aws_iam_role.r2 any:* all/unknown',
    'aws_iam_role.r2 aws_s3_bucket.b pattern/listed',
    'aws_iam_role.r3 aws_s3_bucket.b listed/all',
  ]);
});

test('terraform の plan（JSON 構文）: Action = "*" を読む', () => {
  const facts = stackFacts(`${FIXTURES}review/fix2-tf/tfj/plan.json`, `${FIXTURES}review/fix2-tf/tfj`);
  assert.ok(grants(facts).includes('aws_iam_role.r any:* all/all'));
});

test('手書き: Action の値の読み方', () => {
  const scopeOf = (action) => grants(policyFacts([`{ Effect = "Allow", Action = ${action}, Resource = "*" },`]));
  assert.deepEqual(scopeOf('["*"]'), ['aws_iam_role.r any:* all/all']);
  assert.deepEqual(scopeOf('["s3:GetObject", "s3:Put*"]'), ['aws_iam_role.r any:* all/pattern']);
  assert.deepEqual(scopeOf('local.actions'), ['aws_iam_role.r any:* all/unknown']);
  assert.deepEqual(scopeOf('"s3:${var.x}"'), ['aws_iam_role.r any:* all/unknown']);
  assert.deepEqual(scopeOf('concat(["s3:GetObject"], var.more)'), ['aws_iam_role.r any:* all/unknown']);
  assert.deepEqual(scopeOf('["s3:GetObject", var.more]'), ['aws_iam_role.r any:* all/unknown']);
});

test('手書き: Resource の "*" を操作と取り違えない', () => {
  assert.deepEqual(grants(policyFacts(['{ Effect = "Allow", Action = "s3:GetObject", Resource = "*" },'])), ['aws_iam_role.r any:* all/listed']);
});

test('手書き: 操作も対象も読めない文は、範囲 unknown で残す', () => {
  assert.deepEqual(grants(policyFacts(['{ Effect = "Allow", Action = var.actions, Resource = var.arns },'])), ['aws_iam_role.r any:* unknown/unknown']);
});

test('手書き: 図に無い相手を書いた文は、対象が読めないのとは区別する', () => {
  assert.deepEqual(grants(policyFacts(['{ Effect = "Allow", Action = "logs:PutLogEvents", Resource = aws_cloudwatch_log_group.l.arn },'])), []);
  assert.deepEqual(grants(policyFacts(['{ Effect = "Allow", Action = "rds-db:connect", Resource = local.db_user_arn },'])), ['aws_iam_role.r any:* unknown/listed']);
  assert.deepEqual(grants(policyFacts(['{ Effect = "Allow", Action = "*", Resource = [var.arn] },'])), ['aws_iam_role.r any:* unknown/all']);
});

test('手書き: Deny の文とコメントアウトした文は、許可にしない', () => {
  assert.deepEqual(grants(policyFacts(['{ Effect = "Deny", Action = "*", Resource = "*" },'])), []);
  assert.deepEqual(grants(policyFacts(['{ Action = var.x, Resource = "*", Effect = "Deny" },'])), []);
  assert.deepEqual(grants(policyFacts(['# { Effect = "Allow", Action = "*", Resource = "*" },', '{ Effect = "Allow", Action = "s3:GetObject", Resource = "*" },'])), ['aws_iam_role.r any:* all/listed']);
  assert.deepEqual(grants(policyFacts(['/* { Effect = "Allow", Action = "*", Resource = "*" }, */'])).length, 1, '文が無ければ、読めない 1 件として残す');
});

test('手書き: Deny の文だけのバケットポリシーは、公開にしない', () => {
  const code = 'resource "aws_s3_bucket_policy" "p" {\n  policy = jsonencode({ Statement = [{ Effect = "Deny", Principal = "*", Action = "s3:*", Resource = "${aws_s3_bucket.b.arn}/*" }] })\n}';
  const policy = { type: 'aws_s3_bucket_policy', name: 'p', unknown: { policy: true }, expressions: { bucket: reference('aws_s3_bucket.b'), policy: reference('aws_s3_bucket.b.arn') } };
  assert.equal(exposureOf(handFacts([bucket, policy], { 'main.tf': code }), 'aws_s3_bucket.b'), undefined);
});

test('手書き: モジュールの Action = s.actions は、呼び出し側の文の一覧を読めたら読めない文にしない', () => {
  const code = 'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({ Statement = [for s in var.statements : { Effect = "Allow", Action = s.actions, Resource = s.resources }] })\n}';
  const call = 'module "m" {\n  source = "./m"\n  statements = [{\n    actions = ["s3:GetObject"]\n    resources = [aws_s3_bucket.b.arn]\n  }]\n}';
  const plan = toPlan({ resources: [role, bucket], generatedFrom: 'test' });
  const policy = { address: 'module.m.aws_iam_role_policy.p', mode: 'managed', type: 'aws_iam_role_policy', name: 'p', values: {} };
  plan.planned_values.root_module.child_modules = [{ address: 'module.m', resources: [policy] }];
  plan.resource_changes = [{ address: policy.address, change: { after_unknown: { policy: true } } }];
  plan.configuration.root_module.module_calls = {
    m: {
      expressions: { statements: { references: ['aws_s3_bucket.b.arn', 'aws_s3_bucket.b'] }, role: reference('aws_iam_role.r') },
      module: { resources: [{ address: 'aws_iam_role_policy.p', mode: 'managed', type: 'aws_iam_role_policy', name: 'p', expressions: { role: { references: ['var.role'] }, policy: { references: ['var.statements'] } } }], variables: { statements: {}, role: {} } },
    },
  };
  const facts = factsWithSource(plan, { 'main.tf': call, 'm/main.tf': code });
  assert.deepEqual(grants(facts), ['aws_iam_role.r aws_s3_bucket.b listed/listed']);
});

function moduleStatementsFacts(statements, { root = {}, inner = {} } = {}) {
  const code = 'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({ Statement = [for s in var.statements : { Effect = "Allow", Action = s.actions, Resource = s.resources }] })\n}';
  const call = `module "m" {\n  source = "./m"\n  statements = [\n    ${statements}\n  ]\n}`;
  const plan = toPlan({ resources: [role], generatedFrom: 'test' });
  const queue = { address: 'aws_sqs_queue.q["a"]', index: 'a', mode: 'managed', type: 'aws_sqs_queue', name: 'q', values: { name: 'a' } };
  plan.planned_values.root_module.resources.push(queue);
  plan.configuration.root_module.resources.push({ address: 'aws_sqs_queue.q', mode: 'managed', type: 'aws_sqs_queue', name: 'q', expressions: {}, for_each_expression: { references: ['local.queues'] } });
  const policy = { address: 'module.m.aws_iam_role_policy.p', mode: 'managed', type: 'aws_iam_role_policy', name: 'p', values: {} };
  plan.planned_values.root_module.child_modules = [{ address: 'module.m', resources: [policy] }];
  plan.resource_changes = [{ address: policy.address, change: { after_unknown: { policy: true } } }];
  plan.configuration.root_module.module_calls = {
    m: {
      expressions: { statements: { references: ['local.consume', 'aws_sqs_queue.q["a"].arn', 'aws_sqs_queue.q["a"]', 'aws_sqs_queue.q'] }, role: reference('aws_iam_role.r') },
      module: { resources: [{ address: 'aws_iam_role_policy.p', mode: 'managed', type: 'aws_iam_role_policy', name: 'p', expressions: { role: { references: ['var.role'] }, policy: { references: ['var.statements'] } } }], variables: { statements: {}, role: {} } },
    },
  };
  const withLocals = (text, locals) => (Object.keys(locals).length ? `${text}\n${localsBlock(locals)}` : text);
  return factsWithSource(plan, { 'main.tf': withLocals(call, root), 'm/main.tf': withLocals(code, inner) });
}

const grantsWithActions = (facts) => facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.from} ${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions} ${r.detail.actions}`).sort();
const grantDetails = (facts) => facts.relations.filter((r) => r.type === 'grant').map((r) => [r.to, r.detail.actions, r.detail.operations]);

test('手書き: locals を渡しても、操作名の一覧でない local は読めない項のまま（渡さないより弱めない）', () => {
  const cases = [
    ['Action = ["s3:GetObject"], Resource = "${local.bucket_arn}/*"', { bucket_arn: 'aws_s3_bucket.b.arn' }],
    ['Action = ["s3:GetObject"], Resource = ["${local.bucket_arn}/*"]', { bucket_arn: 'aws_s3_bucket.b.arn' }],
    ['Action = ["s3:GetObject"], Resource = ["arn:aws:s3:::${local.name}/*"]', { name: '"data"' }],
    ['Action = local.a != null ? local.a : ["s3:*"], Resource = aws_s3_bucket.b.arn', { a: '["s3:GetObject"]' }],
    ['Action = local.a, Resource = aws_s3_bucket.b.arn', { a: 'concat(["s3:GetObject"], var.more)' }],
    ['Action = local.a, Resource = aws_s3_bucket.b.arn', { a: '["s3:GetObject"] == var.x ? ["s3:GetObject"] : ["s3:*"]' }],
  ];
  for (const [statement, locals] of cases) {
    const code = [`{ Effect = "Allow", ${statement} },`];
    assert.deepEqual(grantsWithActions(policyFacts(code, locals)), grantsWithActions(policyFacts(code)), statement);
  }
});

test('手書き: Action = local.x の値が操作名の一覧なら読む', () => {
  const code = ['{ Effect = "Allow", Action = local.read, Resource = aws_s3_bucket.b.arn },'];
  assert.deepEqual(grantsWithActions(policyFacts(code, { read: '["s3:GetObject", "s3:ListBucket"]' })), ['aws_iam_role.r aws_s3_bucket.b listed/listed s3:GetObject,s3:ListBucket']);
});

test('手書き: Resource の添字の文字列（q["a"] の "a"）を、図の外の相手にしない', () => {
  const facts = moduleStatementsFacts('{ actions = ["sqs:ReceiveMessage"], resources = [aws_sqs_queue.q["a"].arn] },');
  assert.deepEqual(grantDetails(facts), [['aws_sqs_queue.q["a"]', ['sqs:ReceiveMessage'], { 'sqs:ReceiveMessage': 'read' }]]);
});

test('手書き: 呼び出し側の actions = local.x は、その local の値を読む。値が無ければ読めないまま', () => {
  const statement = '{ actions = local.consume, resources = [aws_sqs_queue.q["a"].arn] },';
  const consume = ['sqs:ReceiveMessage', 'sqs:DeleteMessage'];
  const read = moduleStatementsFacts(statement, { root: { consume: '["sqs:ReceiveMessage", "sqs:DeleteMessage"]' } });
  assert.deepEqual(grantDetails(read), [['aws_sqs_queue.q["a"]', consume, { 'sqs:ReceiveMessage': 'read', 'sqs:DeleteMessage': 'write' }]]);
  assert.deepEqual(grants(read), ['aws_iam_role.r aws_sqs_queue.q["a"] listed/listed']);
  const unread = moduleStatementsFacts(statement);
  assert.deepEqual(grants(unread).filter((g) => g.includes('aws_sqs_queue')), ['aws_iam_role.r aws_sqs_queue.q["a"] listed/unknown']);
  assert.deepEqual(grants(moduleStatementsFacts(statement, { inner: { consume: '["sqs:ReceiveMessage"]' } })).filter((g) => g.includes('aws_sqs_queue')), ['aws_iam_role.r aws_sqs_queue.q["a"] listed/unknown']);
});

test('terraform の plan: エイリアスに付けた関数 URL の公開を読む。未対応に数えない', () => {
  assert.equal(exposureOf(tf2, 'aws_lambda_function.fn'), 'public');
  assert.equal(exposureOf(tf2, 'aws_lambda_function.fn2'), 'public');
  assert.ok(tf2.relations.some((r) => r.type === 'internet-access' && r.to === 'aws_lambda_function.fn'));
  assert.deepEqual(tf2.meta.unsupported, {});
});

test('手書き: エイリアスを指す実行許可とイベントソースも、関数を指したのと同じ', () => {
  const fn = { type: 'aws_lambda_function', name: 'f', values: { function_name: 'f' } };
  const queue = { type: 'aws_sqs_queue', name: 'q', values: { name: 'q' } };
  const alias = { type: 'aws_lambda_alias', name: 'a', values: { name: 'live' }, expressions: { function_name: reference('aws_lambda_function.f.function_name') } };
  const permission = { type: 'aws_lambda_permission', name: 'p', values: { principal: '*', action: 'lambda:InvokeFunction' }, expressions: { function_name: reference('aws_lambda_alias.a.function_name') } };
  const mapping = { type: 'aws_lambda_event_source_mapping', name: 'm', expressions: { function_name: reference('aws_lambda_alias.a.arn'), event_source_arn: reference('aws_sqs_queue.q.arn') } };
  const facts = handFacts([fn, queue, alias, permission, mapping]);
  assert.equal(exposureOf(facts, 'aws_lambda_function.f'), 'public');
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'aws_sqs_queue.q' && r.to === 'aws_lambda_function.f'));
});

const attachment = (fields) => ({ type: 'aws_iam_role_policy_attachment', name: 'a', expressions: { role: reference('aws_iam_role.r') }, ...fields });

test('手書き: plan の外の顧客管理ポリシーは、範囲 unknown の preset で残す', () => {
  const arn = (name) => attachment({ values: { policy_arn: `arn:aws:iam::123456789012:policy/team/${name}` } });
  assert.deepEqual(grants(handFacts([role, arn('app')])), ['aws_iam_role.r preset:app unknown/unknown']);
  assert.deepEqual(grants(handFacts([role, arn('AdministratorAccess')])), ['aws_iam_role.r preset:AdministratorAccess unknown/unknown'], '名前が同じでも AWS 管理ポリシーではない');
  const managed = attachment({ values: { policy_arn: 'arn:aws:iam::aws:policy/AdministratorAccess' } });
  assert.deepEqual(grants(handFacts([role, managed])), ['aws_iam_role.r preset:AdministratorAccess all/all']);
  const facts = handFacts([{ ...role, values: { name: 'r', managed_policy_arns: ['arn:aws:iam::123456789012:policy/x'] } }]);
  assert.deepEqual(facts.relations.find((r) => r.type === 'grant').detail, { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [], known: false, unread: true });
});

test('手書き: data で引いた AWS 管理ポリシーと、plan の中の顧客管理ポリシーは今までどおり読む', () => {
  const doc = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: 's3:GetObject', Resource: '*' }] });
  const arn = 'arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole';
  const data = { type: 'aws_iam_policy', name: 'd', mode: 'data', values: { arn, name: 'AWSLambdaBasicExecutionRole', policy: doc } };
  const viaData = attachment({ values: { policy_arn: arn }, expressions: { role: reference('aws_iam_role.r'), policy_arn: reference('data.aws_iam_policy.d.arn') } });
  assert.deepEqual(grants(handFacts([role, data, viaData])), ['aws_iam_role.r any:* all/listed', 'aws_iam_role.r preset:AWSLambdaBasicExecutionRole unknown/unknown']);
  const own = { type: 'aws_iam_policy', name: 'p', values: { arn: 'arn:aws:iam::123456789012:policy/p', policy: doc } };
  const viaArn = attachment({ values: { policy_arn: own.values.arn }, expressions: { role: reference('aws_iam_role.r'), policy_arn: reference('aws_iam_policy.p.arn') } });
  assert.deepEqual(grants(handFacts([role, own, viaArn])), ['aws_iam_role.r any:* all/listed']);
});

test('手書き: policy_arn が読めなくても、付いていることは残す', () => {
  const unread = attachment({ unknown: { policy_arn: true }, expressions: { role: reference('aws_iam_role.r'), policy_arn: { references: ['var.arn'] } } });
  assert.deepEqual(grants(handFacts([role, unread])), ['aws_iam_role.r preset:未確定のポリシー unknown/unknown']);
});

test('手書きの CloudFormation: plan の外の管理ポリシーとユーザーの権限', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-review-'));
  try {
    const path = join(dir, 't.yaml');
    writeFileSync(path, `Resources:
  R:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument: {Statement: [{Effect: Allow, Principal: {Service: lambda.amazonaws.com}, Action: sts:AssumeRole}]}
      ManagedPolicyArns: ["arn:aws:iam::123456789012:policy/customer-admin"]
  U:
    Type: AWS::IAM::User
    Properties:
      Policies: [{PolicyName: p, PolicyDocument: {Statement: [{Effect: Allow, Action: "*", Resource: "*"}]}}]
`);
    assert.deepEqual(grants(stackFacts(path)), ['aws_iam_role.R preset:customer-admin unknown/unknown', 'aws_iam_user.U any:* all/all']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('手書き: ユーザーとグループも権限の主体として読む（インライン、アタッチ、共有のアタッチ）', () => {
  const doc = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] });
  const user = { type: 'aws_iam_user', name: 'u', values: { name: 'u' } };
  const group = { type: 'aws_iam_group', name: 'g', values: { name: 'g' } };
  const facts = handFacts([
    user,
    group,
    { type: 'aws_iam_user_policy', name: 'p', values: { policy: doc }, expressions: { user: reference('aws_iam_user.u') } },
    { type: 'aws_iam_group_policy', name: 'p', values: { policy: doc }, expressions: { group: reference('aws_iam_group.g') } },
    { type: 'aws_iam_user_policy_attachment', name: 'a', values: { policy_arn: 'arn:aws:iam::aws:policy/AdministratorAccess' }, expressions: { user: reference('aws_iam_user.u') } },
    { type: 'aws_iam_group_policy_attachment', name: 'a', values: { policy_arn: 'arn:aws:iam::123456789012:policy/x' }, expressions: { group: reference('aws_iam_group.g') } },
    { type: 'aws_iam_policy_attachment', name: 's', values: { policy_arn: 'arn:aws:iam::aws:policy/ReadOnlyAccess' }, expressions: { users: reference('aws_iam_user.u'), groups: reference('aws_iam_group.g') } },
  ]);
  assert.deepEqual(grants(facts), [
    'aws_iam_group.g any:* all/all',
    'aws_iam_group.g preset:ReadOnlyAccess unknown/unknown',
    'aws_iam_group.g preset:x unknown/unknown',
    'aws_iam_user.u any:* all/all',
    'aws_iam_user.u preset:AdministratorAccess all/all',
    'aws_iam_user.u preset:ReadOnlyAccess unknown/unknown',
  ]);
  assert.deepEqual(facts.meta.unsupported, {});
});

test('手書きの ARM: 数値の機密も伏せる。真偽値は読める', () => {
  const doc = {
    $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#',
    contentVersion: '1.0.0.0',
    resources: [
      { type: 'Microsoft.Sql/servers', apiVersion: '2022-05-01-preview', name: 's', location: 'x', properties: { administratorLogin: 'a', administratorLoginPassword: 56565656 } },
      { type: 'Microsoft.Web/sites', apiVersion: '2022-09-01', name: 'w', location: 'x', properties: { siteConfig: { appSettings: [{ name: 'DB_PASSWORD', value: 'plain-app-setting' }, { name: 'LOG_LEVEL', value: 'info' }] } } },
    ],
  };
  const text = JSON.stringify(factsOf(doc, { name: 't.json' }));
  assert.ok(!text.includes('56565656'));
  assert.ok(text.includes('info'));
});

test('手書きの Pulumi: 目印の付いた秘密は、数値でも値を残さない', () => {
  const secret = { '4dabf18193072939515e22adb298388d': '1b47061264138c4ac30d75fd1eb44270', plaintext: '56565656' };
  const doc = { deployment: { resources: [{ urn: 'urn:pulumi:d::p::aws:rds/instance:Instance::d', type: 'aws:rds/instance:Instance', custom: true, inputs: { port: secret }, outputs: { port: secret } }] } };
  assert.ok(!JSON.stringify(factsOf(doc)).includes('56565656'));
});

const grantsWithActionsOf = (statements, locals) => grantsWithActions(policyFacts(statements, locals));
const READ_BUCKET = ['aws_iam_role.r aws_s3_bucket.b listed/listed s3:GetObject'];

test('手書き: 文字列の中の #、//、/* はコメントにせず、その後ろの式も読む', () => {
  for (const sid of ['x#y//z/*w', 'x\\"#y', '${lookup(m, "#")}#x', '${{ b = 1 }.b}#x']) {
    assert.deepEqual(grantsWithActionsOf([`{ Sid = "${sid}", Effect = "Allow", Action = "s3:GetObject", Resource = aws_s3_bucket.b.arn }, # c`]), READ_BUCKET, sid);
  }
});

test('手書き: locals の値の後ろの #、//、/* */ のコメントは、値として読まない', () => {
  for (const read of ['["s3:GetObject"] # "s3:*"', '["s3:GetObject"] // "s3:*"', '/* "s3:*" */ ["s3:GetObject"]']) {
    assert.deepEqual(grantsWithActionsOf(['{ Effect = "Allow", Action = local.read, Resource = aws_s3_bucket.b.arn },'], { read }), READ_BUCKET, read);
  }
});

test('手書き: 複数行の /* */ の中の文は、許可にしない', () => {
  assert.deepEqual(grantsWithActionsOf(['/* { Effect = "Allow", Action = "*",', ' Resource = "*" }, */ { Effect = "Allow", Action = "s3:GetObject", Resource = aws_s3_bucket.b.arn },']), READ_BUCKET);
});

test('手書き: ヒアドキュメントの中の # で始まる行は、コメントとして消さずに読む', () => {
  const code = ['resource "aws_iam_role_policy" "p" {', '  policy = <<EOT', '{"Statement": [{"Effect": "Allow", "Action": "s3:GetObject",', '# "Resource": "*"}]}', 'EOT', '}'].join('\n');
  const policy = { type: 'aws_iam_role_policy', name: 'p', unknown: { policy: true }, expressions: { role: reference('aws_iam_role.r') } };
  assert.ok(grantsWithActions(handFacts([role, bucket, policy], { 'main.tf': code })).includes('aws_iam_role.r any:* all/listed s3:GetObject'));
});

function withUnits(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-review-'));
  try {
    cpSync(`${FIXTURES}terragrunt/mock`, dir, { recursive: true });
    return edit(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const subnetOfWeb = (facts) => facts.relations.filter((r) => r.type === 'in-subnet' && r.from.endsWith('aws_instance.web')).map((r) => r.to.split('.')[1]);
const appHcl = (dir) => join(dir, 'app/terragrunt.hcl');
const rewrite = (dir, change) => writeFileSync(appHcl(dir), change(readFileSync(appHcl(dir), 'utf8')));

test('手書きの terragrunt.hcl: コメントアウトした config_path を読まない', () => {
  for (const comment of ['# config_path = "../other"', '// config_path = "../other"', '/* config_path = "../other" */']) {
    const subnets = withUnits((dir) => {
      cpSync(`${dir}/vpc`, `${dir}/other`, { recursive: true });
      rewrite(dir, (text) => text.replace('  config_path = "../vpc"', `  ${comment}\n  config_path = "../vpc"`));
      return subnetOfWeb(stackFacts(dir));
    });
    assert.deepEqual(subnets, ['vpc'], comment);
  }
});

test('手書きの terragrunt.hcl: コメントアウトした inputs を読まない', () => {
  const subnets = withUnits((dir) => {
    rewrite(dir, (text) => text.replace(/^  subnet_id .*$/m, '  # subnet_id = dependency.vpc.outputs.subnet_id'));
    return subnetOfWeb(stackFacts(dir));
  });
  assert.deepEqual(subnets, []);
});

test('手書きの terragrunt.hcl: 文字列の中の # を削らない', () => {
  const subnets = withUnits((dir) => {
    cpSync(`${dir}/vpc`, `${dir}/vpc#1`, { recursive: true });
    rmSync(`${dir}/vpc`, { recursive: true });
    rewrite(dir, (text) => text.replace('config_path = "../vpc"', 'config_path = "../vpc#1" # 接続先'));
    return subnetOfWeb(stackFacts(dir));
  });
  assert.deepEqual(subnets, ['vpc-1']);
});

test('手書きの terragrunt.hcl: 字下げした dependency と 1 行の inputs を読む', () => {
  const subnets = withUnits((dir) => {
    rewrite(dir, (text) =>
      text
        .replace('dependency "vpc" {', '  dependency "vpc" {')
        .replace(/^inputs = \{[\s\S]*$/m, 'inputs = { subnet_id = dependency.vpc.outputs.subnet_id, subnet_ids = dependency.vpc.outputs.subnet_ids, sg_ids = dependency.vpc.outputs.sg_ids, role_arn = dependency.vpc.outputs.role_arn }\n'),
    );
    return subnetOfWeb(stackFacts(dir));
  });
  assert.deepEqual(subnets, ['vpc']);
});

test('手書きの terragrunt.hcl: merge の inputs は読まず、unknown のまま', () => {
  const facts = withUnits((dir) => {
    rewrite(dir, (text) => text.replace('inputs = {', 'inputs = merge({ x = 1 }, {').replace(/\}\s*$/, '})\n'));
    return stackFacts(dir);
  });
  assert.deepEqual(subnetOfWeb(facts), []);
  assert.equal(exposureOf(facts, 'module.app.aws_instance.web'), 'unknown');
});

test('手書き: x-vpc と x/vpc のユニットは名前が衝突しない', () => {
  const names = withUnits((dir) => {
    cpSync(`${dir}/vpc`, `${dir}/x-vpc`, { recursive: true });
    cpSync(`${dir}/vpc`, `${dir}/x/vpc`, { recursive: true });
    const { plan } = readStack(dir);
    return Object.keys(plan.configuration.root_module.module_calls).sort();
  });
  assert.equal(new Set(names).size, 4);
  assert.deepEqual(names.filter((n) => !n.startsWith('x-vpc-')), ['app', 'vpc']);
});

test('JSON 構文の dynamic は、オブジェクトでも配列でも同じブロックになる', () => {
  const doc = (dynamic) => JSON.stringify({ resource: { aws_security_group: { s: { dynamic } } } });
  const body = { for_each: [22], content: { from_port: 22, security_groups: ['${aws_security_group.peer.id}'] } };
  const group = (name) => ({ type: 'aws_security_group', name, values: { name } });
  const refsOf = (dynamic) => factsWithSource(toPlan({ resources: [group('s'), group('peer')] }), { 'main.tf.json': doc(dynamic) }).configs['aws_security_group.s'].refs;
  assert.deepEqual(refsOf({ ingress: body }), ['aws_security_group.peer']);
  assert.deepEqual(refsOf([{ ingress: body }]), ['aws_security_group.peer']);
  assert.deepEqual(refsOf({ ingress: [body] }), ['aws_security_group.peer']);
});

test('terraform の plan（JSON 構文）: 配列の dynamic の firewall-allow を読む', () => {
  const facts = stackFacts(`${FIXTURES}review/fix2-tf/tfj/plan.json`, `${FIXTURES}review/fix2-tf/tfj`);
  assert.ok(facts.relations.some((r) => r.type === 'firewall-allow' && r.from === 'aws_security_group.a' && r.to === 'aws_security_group.dyn'));
});
