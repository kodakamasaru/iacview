import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { toPlan } from '../../intermediate.mjs';
import { factsOfPath } from '../../../test/support/inputs/input.mjs';
import { factsWithSource } from '../../../test/support/inputs/terraform.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../cloudformation/test/fixtures/fix5-rest/${name}`, import.meta.url));
const tfe = (name) => fileURLToPath(new URL(`./fixtures/fix5-tfe/${name}`, import.meta.url));

const EMPTY_PLAN = { configuration: { root_module: {} }, planned_values: { root_module: {} } };

test('手書き: sensitive の属性のあるコード片は、そばのコメントの前の値も残さない', () => {
  const code = 'resource "aws_ssm_parameter" "p" {\n  name  = "/p"\n  # value = "LEAK-comment"\n  value = "LEAK"\n}';
  const codeOf = (sensitive) => factsWithSource(toPlan({ resources: [{ type: 'aws_ssm_parameter', name: 'p', values: { name: '/p' }, sensitive }] }), { 'main.tf': code }).sources['aws_ssm_parameter.p'].code;
  const masked = codeOf({ value: true });
  assert.ok(!masked.includes('LEAK'));
  assert.ok(masked.includes('name  = "/p"'));
  assert.equal(codeOf(undefined), code);
});

for (const [name, plan, dir] of [
  ['実 plan の tfe', tfe('plan.json'), tfe('')],
  ['手書きの CloudFormation の NoEcho と環境変数', fixture('noecho.yaml')],
]) {
  test(`${name}: 正本のどこにも値が残らない`, () => {
    assert.deepEqual(JSON.stringify(factsOfPath(plan, dir)).match(/LEAK(?!-env|-ecs)[\w-]*/g), null);
  });
}

test('手書き: sensitive の値が "*" でも、別のリソースの "*" を読める。値は正本に残らない', () => {
  const resource = (type, name, values, extra = {}) => ({ type, name, values, expressions: {}, ...extra });
  const plan = toPlan({
    resources: [
      resource('aws_ssm_parameter', 's', { name: 's', value: '*' }, { sensitive: { value: true } }),
      resource('aws_ssm_parameter', 't', { name: 't', value: 'LEAK-other' }, { sensitive: { value: true } }),
      resource('aws_iam_role', 'r', { name: 'r' }),
      { ...resource('aws_iam_role_policy', 'p', { name: 'p' }, { unknown: { policy: true } }), expressions: { role: { references: ['aws_iam_role.r.id', 'aws_iam_role.r'] }, policy: { references: [] } } },
    ],
  });
  const code = 'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({ Statement = [{ Effect = "Allow", Action = "s3:GetObject", Resource = "*", Sid = "LEAK-other" }] })\n}';
  const facts = factsWithSource(plan, { 'main.tf': code });
  const grant = facts.relations.find((r) => r.type === 'grant' && r.from === 'aws_iam_role.r');
  assert.ok(grant, '権限が読めない');
  assert.equal(grant.detail.scope.targets, 'all');
  assert.ok(!JSON.stringify(facts).includes('LEAK-other'));
});

test('手書き: 同じファイルの続くブロックも、それぞれの終わりまでをコード片にする。閉じないブロックはファイルの終わりまで', () => {
  const code = ['resource "a" "x" {', '}', 'resource "a" "y" {', '  l = [', '    1,', '  ]', '}', 'resource "a" "z" {', '  b'].join('\n');
  const { sources } = factsWithSource(EMPTY_PLAN, { 'main.tf': code });
  assert.deepEqual(Object.fromEntries(Object.entries(sources).map(([address, s]) => [address, [s.line, s.code]])), {
    'a.x': [1, 'resource "a" "x" {\n}'],
    'a.y': [3, 'resource "a" "y" {\n  l = [\n    1,\n  ]\n}'],
    'a.z': [8, 'resource "a" "z" {\n  b'],
  });
});

test('手書き: 1 ファイル 4000 ブロックの読み取りが、ファイルの大きさの 2 乗にならない', () => {
  const text = Array.from({ length: 4000 }, (_, i) => `resource "aws_s3_bucket" "b${i}" {\n  bucket = "b${i}"\n  tags = {\n    Name = "x"\n    Env  = "y"\n  }\n}\n`).join('\n');
  const start = performance.now();
  assert.equal(Object.keys(factsWithSource(EMPTY_PLAN, { 'main.tf': text }).sources).length, 4000);
  assert.ok(performance.now() - start < 3000);
});
