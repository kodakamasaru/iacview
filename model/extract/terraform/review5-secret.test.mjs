// PR #1 の 5 回目のレビューの指摘の回帰テスト: コード片の伏せ漏れ、ソースの読み取りの速度。
// fixtures/review/fix5-rest の tfe は実際の terraform plan で、env-pairs.yaml と noecho.yaml は手書きのテンプレート。ほかの入力はテストの中の手書き
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { toPlan } from '../iac/intermediate.mjs';
import { readStack } from '../iac/load.mjs';
import { blockEnd, maskExpressions, scanSource } from './source.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/review/fix5-rest/${name}`, import.meta.url));

function factsOf(plan, dir) {
  const { plan: read, sources, ...scanned } = readStack(plan, dir);
  return extractFacts(read, sources, scanned);
}

test('手書き: sensitive の属性のあるコード片は、そばのコメントの前の値も残さない', () => {
  const code = 'resource "aws_ssm_parameter" "p" {\n  name  = "/p"\n  # value = "LEAK-comment"\n  value = "LEAK"\n}';
  const masked = maskExpressions(code, [['value']]);
  assert.ok(!masked.includes('LEAK'));
  assert.ok(masked.includes('name  = "/p"'));
  assert.equal(maskExpressions(code, []), code);
});

for (const [name, plan, dir] of [
  ['実 plan の tfe', fixture('tfe/plan.json'), fixture('tfe')],
  ['手書きの CloudFormation の NoEcho と環境変数', fixture('noecho.yaml')],
]) {
  test(`${name}: 正本のどこにも値が残らない`, () => {
    // 印の無い環境変数は対象外。IaC が機密と示した値だけを伏せる
    assert.deepEqual(JSON.stringify(factsOf(plan, dir)).match(/LEAK(?!-env|-ecs)[\w-]*/g), null);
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
    generatedFrom: 'test',
  });
  const code = 'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({ Statement = [{ Effect = "Allow", Action = "s3:GetObject", Resource = "*", Sid = "LEAK-other" }] })\n}';
  const facts = extractFacts(plan, { 'aws_iam_role_policy.p': { file: 'main.tf', line: 1, code } });
  const grant = facts.relations.find((r) => r.type === 'grant' && r.from === 'aws_iam_role.r');
  assert.ok(grant, '権限が読めない');
  assert.equal(grant.detail.scope.targets, 'all');
  assert.ok(!JSON.stringify(facts).includes('LEAK-other'));
});

test('手書き: blockEnd は同じ配列の別の行からでも正しく、配列ごとに結果が変わらない', () => {
  const lines = ['a {', '}', 'b = [', '  1,', ']', 'c = "x"'];
  assert.deepEqual([0, 2, 5].map((start) => blockEnd(lines, start)), [1, 4, 5]);
  assert.equal(blockEnd(['a {', '  b'], 0), 1);
});

test('手書き: 1 ファイル 4000 ブロックの読み取りが、ファイルの大きさの 2 乗にならない', () => {
  const text = Array.from({ length: 4000 }, (_, i) => `resource "aws_s3_bucket" "b${i}" {\n  bucket = "b${i}"\n  tags = {\n    Name = "x"\n    Env  = "y"\n  }\n}\n`).join('\n');
  const start = performance.now();
  assert.equal(Object.keys(scanSource('main.tf', text)).length, 4000);
  assert.ok(performance.now() - start < 3000);
});
