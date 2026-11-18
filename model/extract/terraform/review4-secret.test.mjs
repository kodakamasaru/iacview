// PR #1 の 4 回目のレビューの指摘の回帰テスト: コード片に残る機密。
// 入力は model/fixtures/review/fix4-secret/code/ の .tf と、そこからダミーの認証情報で取った実際の terraform plan。
// 「手書き」と書いたテストの入力は、このファイルの中で組み立てたもの。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { maskText } from '../config.mjs';
import { extractFacts } from '../facts.mjs';
import { positions, valueOf } from '../iac/unread-invariant.mjs';
import { sensitiveExpressions, sensitiveStrings } from '../sensitive.mjs';
import { blockEnd, maskExpressions, scanStack } from './source.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));
const planOf = (dir) => JSON.parse(readFileSync(fixture(`${dir}/plan.json`), 'utf8'));
const factsOf = (dir, plan = planOf(dir)) => {
  const { sources, ...scanned } = scanStack(fixture(dir));
  return extractFacts(plan, sources, scanned);
};
const CODE = 'review/fix4-secret/code';
const facts = factsOf(CODE);
const codeOf = (address) => facts.sources[address].code;

test('実 plan: 機密は式の形によらず、正本のどこにも残らない', () => {
  const text = JSON.stringify(facts);
  assert.deepEqual([...new Set(text.match(/SENTINEL\w*|postgres:\/\//g) ?? [])], []);
});

test('実 plan: jsonencode、ヒアドキュメント、連結、sensitive() の式は丸ごと伏せ、ほかの属性は残す', () => {
  assert.match(codeOf('aws_secretsmanager_secret_version.jsonencoded'), /secret_id = aws_secretsmanager_secret\.s\.id\n {2}secret_string = "\*{8}"\n\}$/);
  assert.match(codeOf('aws_ssm_parameter.heredoc'), /type {2}= "SecureString"\n {2}value = "\*{8}"\n\}$/);
  assert.match(codeOf('aws_db_instance.joined'), /username {10}= "admin"\n {2}password {10}= "\*{8}"\n\}$/);
  assert.match(codeOf('aws_lambda_function.literal_map'), /environment \{\n {4}variables = "\*{8}"\n {2}\}/);
  assert.match(codeOf('aws_lambda_function.var_map'), /environment \{\n {4}variables = "\*{8}"\n {2}\}/);
});

test('実 plan: 変数を経由した値と for_each、count のインスタンスも、ブロックのコード片で伏せる', () => {
  assert.match(codeOf('aws_db_instance.via_var'), /password {10}= "\*{8}"/);
  assert.match(codeOf('aws_ssm_parameter.each'), /for_each = "\*{8}"[\s\S]*value = "\*{8}"/);
  assert.match(codeOf('aws_ssm_parameter.counted'), /value = "\*{8}"/);
});

test('実 plan: モジュールの中のリソースと、中で sensitive になる引数を伏せる。2 段の呼び出しでもさかのぼる', () => {
  assert.match(codeOf('module.db.aws_ssm_parameter.inner'), /value = "\*{8}"/);
  assert.match(codeOf('module.db'), /password = "\*{8}"/);
  assert.match(codeOf('module.db'), /note {5}= "\*{8}"/);
  assert.match(codeOf('module.db'), /source {3}= "\.\/modules\/db"/);
  assert.match(codeOf('module.outer'), /secret = "\*{8}"/);
  assert.match(codeOf('module.outer.module.inner'), /password = "\*{8}"/);
});

test('実 plan: 中括弧の数が合わないヒアドキュメントで、次のブロックがコード片に混ざらない', () => {
  assert.match(codeOf('aws_ssm_parameter.brace'), /^resource "aws_ssm_parameter" "brace" \{[\s\S]*\}$/);
  assert.doesNotMatch(codeOf('aws_ssm_parameter.brace'), /after_brace/);
});

test('実 plan: 伏せた式の中も、公開の読み取りには使う', () => {
  const plan = planOf(CODE);
  const address = 'aws_s3_bucket_policy.site';
  plan.planned_values.root_module.resources.find((r) => r.address === address).sensitive_values = { policy: true };
  plan.resource_changes.find((c) => c.address === address).change.after_sensitive = { policy: true };
  const hidden = factsOf(CODE, plan);
  assert.match(hidden.sources[address].code, /policy = "\*{8}"\n\}$/);
  assert.equal(facts.resources.find((r) => r.id === 'aws_s3_bucket.site').exposure, 'public');
  assert.equal(hidden.resources.find((r) => r.id === 'aws_s3_bucket.site').exposure, 'public');
  assert.deepEqual(hidden.relations.map((r) => r.id), facts.relations.map((r) => r.id));
});

test('手書き: sensitive な map の中の文字列も、別の場所に書かれていたら伏せる', () => {
  const plan = {
    planned_values: { root_module: { resources: [{ address: 'x.y', values: { variables: { A: 'value-a', B: { C: ['value-c'] }, N: 1 } }, sensitive_values: { variables: true } }] } },
  };
  assert.deepEqual(sensitiveStrings(plan), ['value-a', 'value-c']);
});

test('手書き: 短い文字列は、値の途中では伏せない', () => {
  assert.equal(maskText('ap-northeast-1 secret-value', ['1', 'secret-value']), 'ap-northeast-1 ********');
});

test('手書き: 値のパスの属性の式の範囲を、構文で決める', () => {
  const code = `resource "a" "b" {
  name = "keep"
  one = "x)" # }
  map = { k = "x", l = "y" }
  list = [
    "a,b",
    "\${join(",", ["}"])}",
  ]
  text = <<EOT
  }
  EOT
  nested {
    inner = foo(
      "x"
    )
    kept = true
  }
  nested {
    inner = "second"
  }
  whole {
    a = 1
  }
  dynamic "generated" {
    for_each = [{ s = "x" }]
    content {
      value = generated.value.s
    }
  }
  last = "keep"
}`;
  const paths = [['one'], ['map', 'k'], ['list', 1], ['text'], ['nested', 0, 'inner'], ['whole', 0], ['generated', 0, 'value'], ['absent']];
  assert.equal(
    maskExpressions(code, paths),
    `resource "a" "b" {
  name = "keep"
  one = "********"
  map = "********"
  list = "********"
  text = "********"
  nested {
    inner = "********"
    kept = true
  }
  nested {
    inner = "********"
  }
  whole { "********" }
  dynamic "generated" { "********" }
  last = "keep"
}`,
  );
});

test('手書き: 1 行に書いたブロックと、引用符付きの属性名も伏せる', () => {
  assert.equal(maskExpressions('resource "a" "b" { "key" = "x", other = 1 }', [['key']]), 'resource "a" "b" { "key" = "********", other = 1 }');
});

test('手書き: Terraform の形でないコード片と、パスの無いものは変えない', () => {
  assert.equal(maskExpressions('Type: AWS::SSM::Parameter\nProperties:\n  value: x', [['value']]), 'Type: AWS::SSM::Parameter\nProperties:\n  value: x');
  assert.equal(maskExpressions('resource "a" "b" {\n  x = 1\n}', []), 'resource "a" "b" {\n  x = 1\n}');
});

test('手書き: ブロックの終わりは、文字列とコメントの中の括弧を数えない', () => {
  const lines = ['resource "a" "b" {', '  x = "{" # {', '  /* } */', '  y = 1', '}', 'resource "c" "d" {', '}'];
  assert.equal(blockEnd(lines, 0), 4);
  assert.equal(blockEnd(['a = <<EOT', '{', 'EOT', 'b = 1'], 0), 2);
  assert.equal(blockEnd(['a = 1', 'b = 2'], 0), 0);
});

test('手書き: sensitive = true の変数を受ける引数は、リソースに届かなくても伏せる', () => {
  const plan = { configuration: { root_module: { module_calls: { m: { expressions: { pw: {} }, module: { variables: { pw: { sensitive: true }, open: {} } } } } } } };
  assert.deepEqual([...sensitiveExpressions(plan)], [['module.m', [['pw']]]]);
});

test('手書き: locals を経由して引数を受けるリソースでも、引数を伏せる', () => {
  const resource = { address: 'a.b', type: 'a', name: 'b', expressions: { secret: { references: ['local.x'] } } };
  const plan = {
    configuration: { root_module: { module_calls: { m: { expressions: { pw: {}, open: {} }, module: { variables: { pw: {}, open: {} }, resources: [resource] } } } } },
    planned_values: { root_module: { child_modules: [{ address: 'module.m', resources: [{ address: 'module.m.a.b', sensitive_values: { secret: true } }] }] } },
  };
  assert.deepEqual(sensitiveExpressions(plan, { 'module.m': { x: ['var.pw'] } }).get('module.m'), [['pw']]);
});

/** plan の文字列の属性を 1 つずつ sensitive にして、式とそのままの文字列がコード片に残らないことを見る */
function leftInCode(dir) {
  const plan = planOf(dir);
  const { sources, ...scanned } = scanStack(fixture(dir));
  const left = [];
  let count = 0;
  for (const resource of plan.planned_values.root_module.resources) {
    const change = plan.resource_changes.find((c) => c.address === resource.address);
    if (!resource.values || !change) continue;
    const original = { resource: resource.sensitive_values, change: change.change.after_sensitive };
    for (const [attr] of Object.entries(resource.values)) {
      const strings = [[attr], ...positions(resource.values[attr]).map((path) => [attr, ...path])].map((path) => valueOf(resource.values, path)).filter((v) => typeof v === 'string' && v.length > 3);
      if (!strings.length) continue;
      count += 1;
      resource.sensitive_values = { ...original.resource, [attr]: true };
      change.change.after_sensitive = { ...original.change, [attr]: true };
      const code = extractFacts(plan, sources, scanned).sources[resource.address]?.code ?? '';
      const written = code.match(new RegExp(`^ {2}${attr}\\s*=\\s*(.*)`, 'm'))?.[1];
      if (written && written !== '"********"') left.push(`${resource.address}.${attr}: ${written}`);
      left.push(...strings.filter((v) => code.includes(`"${v}"`)).map((v) => `${resource.address}.${attr}: ${v}`));
    }
    resource.sensitive_values = original.resource;
    change.change.after_sensitive = original.change;
  }
  return { count, left };
}

for (const dir of ['style/base', 'style/cdktf']) {
  test(`${dir}: どの属性を sensitive にしても、その式と値の文字列はコード片に残らない`, () => {
    const { count, left } = leftInCode(dir);
    assert.ok(count > 20);
    assert.deepEqual(left, []);
  });
}
