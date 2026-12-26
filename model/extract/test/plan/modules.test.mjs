import test from 'node:test';
import assert from 'node:assert/strict';
import { reference, toPlan } from '../../../../iac/intermediate.mjs';
import { factsWithSource, refsIn } from '../../../../test/support/inputs/terraform.mjs';

const LAMBDA = 'resource "aws_lambda_function" "this" {\n  dynamic "environment" {\n    for_each = [1]\n    content {\n      variables = { QUEUE = aws_sqs_queue.q.url }\n    }\n  }\n}\nresource "aws_sqs_queue" "q" {\n}\n';

function modulePlan(path) {
  const inner = { resources: [{ address: 'aws_lambda_function.this', mode: 'managed', type: 'aws_lambda_function', name: 'this', expressions: {} }, { address: 'aws_sqs_queue.q', mode: 'managed', type: 'aws_sqs_queue', name: 'q', expressions: {} }] };
  const names = path.split('.').filter((p) => p !== 'module');
  const module = names.reduceRight((child, name) => ({ module_calls: { [name]: { expressions: {}, module: child } } }), inner);
  const address = (r) => `${path}.${r}`;
  return {
    configuration: { root_module: module },
    planned_values: {
      root_module: {
        child_modules: [{
          address: path,
          resources: [
            { address: address('aws_lambda_function.this'), mode: 'managed', type: 'aws_lambda_function', name: 'this', values: {} },
            { address: address('aws_sqs_queue.q'), mode: 'managed', type: 'aws_sqs_queue', name: 'q', values: {} },
          ],
        }],
      },
    },
  };
}

const EMPTY_PLAN = { configuration: { root_module: {} }, planned_values: { root_module: {} } };

const queueOfLambda = (path, files) => refsIn(factsWithSource(modulePlan(path), files), `${path}.aws_lambda_function.this`);

const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const policy = { type: 'aws_iam_role_policy', name: 'p', unknown: { policy: true }, expressions: { role: reference('aws_iam_role.r'), policy: reference('aws_s3_bucket.b.arn') } };

function actionsFromLocal(local, locals) {
  const code = `resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({ Statement = [{ Effect = "Allow", Action = local.${local}, Resource = aws_s3_bucket.b.arn }] })\n}\n${locals}`;
  const facts = factsWithSource(toPlan({ resources: [role, bucket, policy] }), { 'main.tf': code });
  return facts.relations.filter((r) => r.type === 'grant' && r.to === 'aws_s3_bucket.b').map((r) => r.detail.actions);
}

test('locals の値は、複数行の値も閉じるまで読み、コメントは値に含めない', () => {
  const locals = 'locals {\n  consume = ["s3:GetObject", "s3:ListBucket"] # "s3:*"\n  names = [\n    "s3:GetObject",\n    "s3:PutObject",\n  ]\n  n = 1\n}\n';
  assert.deepEqual(actionsFromLocal('consume', locals), [['s3:GetObject', 's3:ListBucket']]);
  assert.deepEqual(actionsFromLocal('names', locals), [['s3:GetObject', 's3:PutObject']]);
});

test('locals の値は、文字列・ヒアドキュメントの中の括弧と = を数えず、閉じ括弧が値と同じ行でも切り詰めない', () => {
  const locals = [
    'locals {',
    '  a = 1',
    '  re = "arn:aws:s3:::x/["',
    '  doc = <<EOT',
    'FOO = ${var.secret} {',
    'EOT',
    '  b = [',
    '    "s3:GetObject", "s3:PutObject"] }',
    'resource "aws_s3_bucket" "b" {',
    '  bucket = "b"',
    '}',
    'locals { one = ["s3:ListBucket"] }',
  ].join('\n');
  assert.deepEqual(actionsFromLocal('b', locals), [['s3:GetObject', 's3:PutObject']]);
  assert.deepEqual(actionsFromLocal('one', locals), [['s3:ListBucket']]);
});

test('module ブロックの source だけをモジュールの置き場所として読む', () => {
  const root = 'terraform {\n  required_providers {\n    aws = {\n      source = "hashicorp/aws"\n    }\n  }\n}\nmodule "a" {\n  source = "./a"\n}\n';
  const facts = factsWithSource(modulePlan('module.a'), { 'main.tf': root, 'a/main.tf': LAMBDA });
  assert.deepEqual(facts.meta.unreadModules, []);
  assert.ok(facts.sources['module.a.aws_lambda_function.this']);
});

test('1 行の module ブロックも読む', () => {
  assert.deepEqual(queueOfLambda('module.a', { 'main.tf': 'module "a" { source = "./a" }\n', 'a/main.tf': LAMBDA }), ['module.a.aws_sqs_queue.q']);
});

test('modules.json のモジュールは、module ブロックを読めなくても使う', () => {
  const manifest = JSON.stringify({ Modules: [{ Key: 'gen', Dir: 'gen' }] });
  assert.deepEqual(queueOfLambda('module.gen', { 'main.tf': '', '.terraform/modules/modules.json': manifest, 'gen/main.tf': LAMBDA }), ['module.gen.aws_sqs_queue.q']);
});

test('.terraform が無くても、ローカルのモジュールの dynamic を読む', () => {
  const files = { 'main.tf': 'module "fn" {\n  source = "./modules/fn"\n}\n', 'modules/fn/main.tf': LAMBDA };
  assert.deepEqual(queueOfLambda('module.fn', files), ['module.fn.aws_sqs_queue.q']);
  assert.deepEqual(factsWithSource(modulePlan('module.fn'), files).meta.unreadModules, []);
});

test('入れ子のローカルモジュールもたどる', () => {
  const files = { 'main.tf': 'module "a" {\n  source = "./a"\n}\n', 'a/main.tf': 'module "b" {\n  source = "../b"\n}\n', 'b/main.tf': LAMBDA };
  assert.deepEqual(queueOfLambda('module.a.module.b', files), ['module.a.module.b.aws_sqs_queue.q']);
});

test('リモートのモジュールと、見つからないローカルのモジュールは未読として返す', () => {
  const facts = factsWithSource(EMPTY_PLAN, { 'main.tf': 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\nmodule "gone" {\n  source = "./gone"\n}\n' });
  assert.deepEqual(facts.meta.unreadModules, ['module.vpc', 'module.gone']);
});

test('modules.json があればリモートのモジュールも読む', () => {
  const manifest = JSON.stringify({ Modules: [{ Key: '', Dir: '.' }, { Key: 'vpc', Dir: '.terraform/modules/vpc' }] });
  const files = { 'main.tf': 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\n', '.terraform/modules/modules.json': manifest, '.terraform/modules/vpc/main.tf': LAMBDA };
  assert.deepEqual(queueOfLambda('module.vpc', files), ['module.vpc.aws_sqs_queue.q']);
  assert.deepEqual(factsWithSource(modulePlan('module.vpc'), files).meta.unreadModules, []);
});
