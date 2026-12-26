import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { factsOf as factsOfInput } from '../../../test/support/inputs/input.mjs';
import { positions, valueOf } from '../../../test/support/unread/unread-invariant.mjs';
import { factsWithSource } from '../../../test/support/inputs/terraform.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../${name}`, import.meta.url));
const planOf = (dir) => JSON.parse(readFileSync(fixture(`${dir}/plan.json`), 'utf8'));
const factsOf = (dir, plan = planOf(dir)) => factsOfInput(plan, { dir: fixture(dir) });
const CODE = 'iac/terraform/test/fixtures/fix4-secret';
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

const resource = (address, values, sensitive) => ({ address, type: address.split('.').at(-2), name: address.split('.').at(-1), mode: 'managed', values, ...(sensitive ? { sensitive_values: sensitive } : {}) });
const planWith = (resources, configs = resources.map(({ address, type, name, mode }) => ({ address, type, name, mode, expressions: {} }))) => ({
  configuration: { root_module: { resources: configs } },
  planned_values: { root_module: { resources } },
});
const configValue = (facts, address, key) => facts.configs[address].config.find((e) => e.key === key)?.value;

test('手書き: sensitive な map の中の文字列も、別の場所に書かれていたら伏せる', () => {
  const facts = factsWithSource(planWith([
    resource('aws_lambda_function.f', { variables: { A: 'value-a', B: { C: ['value-c'] }, N: 1 } }, { variables: true }),
    resource('aws_ssm_parameter.p', { name: 'value-a', description: 'value-c', type: 'String' }),
  ]));
  assert.equal(configValue(facts, 'aws_ssm_parameter.p', 'name'), '********');
  assert.equal(configValue(facts, 'aws_ssm_parameter.p', 'description'), '********');
  assert.equal(configValue(facts, 'aws_ssm_parameter.p', 'type'), 'String');
});

test('手書き: 短い文字列は、値の途中では伏せない', () => {
  const facts = factsWithSource(planWith([
    resource('aws_ssm_parameter.secret', { value: 'secret-value', version: '1' }, { value: true, version: true }),
    resource('aws_ssm_parameter.p', { description: 'ap-northeast-1 secret-value' }),
  ]));
  assert.equal(configValue(facts, 'aws_ssm_parameter.p', 'description'), 'ap-northeast-1 ********');
});

const codeMasked = (code, sensitive) => {
  const [, type, name] = code.match(/^resource "([\w-]+)" "([\w-]+)"/);
  return factsWithSource(planWith([resource(`${type}.${name}`, {}, sensitive)]), { 'main.tf': code }).sources[`${type}.${name}`].code;
};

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
  const sensitive = { one: true, map: { k: true }, list: [false, true], text: true, nested: [{ inner: true }, { inner: true }], whole: [true], generated: [{ value: true }], absent: true };
  assert.equal(
    codeMasked(code, sensitive),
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
  assert.equal(codeMasked('resource "a" "b" { "key" = "x", other = 1 }', { key: true }), 'resource "a" "b" { "key" = "********", other = 1 }');
});

test('手書き: 伏せる値の無いコード片は変えない', () => {
  assert.equal(codeMasked('resource "a" "b" {\n  x = 1 # c\n}', undefined), 'resource "a" "b" {\n  x = 1 # c\n}');
});

test('手書き: ブロックの終わりは、文字列とコメントとヒアドキュメントの中の括弧を数えない', () => {
  const code = ['resource "a" "b" {', '  x = "{" # {', '  /* } */', '  y = <<EOT', '{', 'EOT', '}', 'resource "c" "d" {', '}'].join('\n');
  const sources = factsWithSource(planWith([]), { 'main.tf': code }).sources;
  assert.equal(sources['a.b'].code, code.split('\n').slice(0, 7).join('\n'));
  assert.equal(sources['c.d'].code, 'resource "c" "d" {\n}');
});

test('手書き: sensitive = true の変数を受ける引数は、リソースに届かなくても伏せる', () => {
  const plan = {
    configuration: { root_module: { module_calls: { m: { expressions: { pw: {}, open: {} }, module: { variables: { pw: { sensitive: true }, open: {} } } } } } },
    planned_values: { root_module: {} },
  };
  const code = codeOfModule(plan, 'module "m" {\n  pw   = "hunter2"\n  open = "visible"\n}\n');
  assert.equal(code, 'module "m" {\n  pw   = "********"\n  open = "visible"\n}');
});

test('手書き: locals を経由して引数を受けるリソースでも、引数を伏せる', () => {
  const plan = {
    configuration: { root_module: { module_calls: { m: { expressions: { pw: {}, open: {} }, module: { variables: { pw: {}, open: {} }, resources: [{ address: 'a.b', type: 'a', name: 'b', mode: 'managed', expressions: { secret: { references: ['local.x'] } } }] } } } } },
    planned_values: { root_module: { child_modules: [{ address: 'module.m', resources: [{ address: 'module.m.a.b', type: 'a', name: 'b', mode: 'managed', values: {}, sensitive_values: { secret: true } }] }] } },
  };
  const files = { 'm/main.tf': 'locals {\n  x = var.pw\n}\nresource "a" "b" {\n  secret = local.x\n}\n' };
  const code = codeOfModule(plan, 'module "m" {\n  source = "./m"\n  pw     = "hunter2"\n  open   = "visible"\n}\n', files);
  assert.equal(code, 'module "m" {\n  source = "./m"\n  pw     = "********"\n  open   = "visible"\n}');
});

function codeOfModule(plan, call, files = {}) {
  return factsWithSource(plan, { 'main.tf': call, ...files }).sources['module.m'].code;
}

function leftInCode(dir) {
  const plan = planOf(dir);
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
      const code = factsOf(dir, plan).sources[resource.address]?.code ?? '';
      const written = code.match(new RegExp(`^ {2}${attr}\\s*=\\s*(.*)`, 'm'))?.[1];
      if (written && written !== '"********"') left.push(`${resource.address}.${attr}: ${written}`);
      left.push(...strings.filter((v) => code.includes(`"${v}"`)).map((v) => `${resource.address}.${attr}: ${v}`));
    }
    resource.sensitive_values = original.resource;
    change.change.after_sensitive = original.change;
  }
  return { count, left };
}

for (const dir of ['test/fixtures/style/base', 'test/fixtures/style/cdktf']) {
  test(`${dir}: どの属性を sensitive にしても、その式と値の文字列はコード片に残らない`, () => {
    const { count, left } = leftInCode(dir);
    assert.ok(count > 20);
    assert.deepEqual(left, []);
  });
}
