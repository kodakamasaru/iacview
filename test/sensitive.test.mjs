import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../model/extract/facts.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeStacks } from '../iac/load.mjs';
import { evaluate } from '../model/evaluate/evaluate.mjs';
import { deriveModel } from '../model/derive/model.mjs';
import { renderHtml, ICONS_SLOT, MODEL_SLOT } from '../model/derive/html.mjs';
import { factsOf, factsOfPath } from './support/inputs/input.mjs';
import { refs } from './support/inputs/model.mjs';

const configValue = (facts, address, key) => facts.configs[address].config.find((entry) => entry.key === key)?.value;
const addressOfType = (facts, type) => facts.resources.find((r) => r.type === type).id;

const TEMPLATE = `<!doctype html><head><title>t</title></head><body>${MODEL_SLOT}${ICONS_SLOT}</body>`;

const cfg = (address, type) => ({ address, type, name: address.split('.').at(-1), mode: 'managed', expressions: {} });
const val = (address, type, values, extra = {}) => ({ address, type, name: address.split('.').at(-1), mode: 'managed', values, ...extra });

function planOf({ planned, ...rest }) {
  return {
    configuration: { root_module: { resources: planned.map((r) => cfg(r.address, r.type)) }, provider_config: { aws: { expressions: { region: { constant_value: 'ap-northeast-1' } } } } },
    planned_values: { root_module: { resources: planned } },
    resource_changes: [],
    ...rest,
  };
}

const htmlOf = (plan, sources = {}) => {
  const facts = extractFacts(plan, sources);
  return { facts, html: renderHtml(TEMPLATE, deriveModel(facts, evaluate(facts))) };
};

const assertAbsent = (text, secrets) => secrets.forEach((s) => assert.ok(!text.includes(s), `残っている: ${s}`));

const SECRET = 'canary-s3cret-value';
const SSM = (value, sensitive = { value: true }) => val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', value }, { sensitive_values: sensitive });

test('sensitive な文字列が別のリソースの主要な属性に入っていても残らない（設定の値）', () => {
  const { facts, html } = htmlOf(
    planOf({
      planned: [
        SSM(SECRET),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `url postgres://u:${SECRET}@db` }),
      ],
    }),
  );
  assertAbsent(html, [SECRET]);
  assert.equal(configValue(facts, 'aws_lambda_function.f', 'description'), 'url postgres://u:********@db');
});

test('タグの表示名、要約、関連する値にも残らない', () => {
  const { html } = htmlOf(
    planOf({
      planned: [
        SSM(SECRET),
        val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16', tags: { Name: `vpc ${SECRET}` } }),
        val('aws_db_instance.d', 'aws_db_instance', { identifier: 'd', engine: SECRET, engine_version: '16', instance_class: 'db.t3.micro', allocated_storage: 20 }),
        val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: `bucket/${SECRET}` }),
      ],
    }),
  );
  assertAbsent(html, [SECRET]);
});

test('ブロックや map ごと sensitive のとき、中の文字列も別の場所で伏せる', () => {
  const { html } = htmlOf(
    planOf({
      planned: [
        val('aws_lambda_function.a', 'aws_lambda_function', { function_name: 'a', environment: [{ variables: { TOKEN: SECRET } }] }, { sensitive_values: { environment: true } }),
        val('aws_lambda_function.b', 'aws_lambda_function', { function_name: 'b', description: SECRET }),
      ],
    }),
  );
  assertAbsent(html, [SECRET]);
});

test('sensitive な値が JSON のとき、中の値も伏せる', () => {
  const { html } = htmlOf(
    planOf({
      planned: [SSM(JSON.stringify({ password: SECRET })), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: SECRET })],
    }),
  );
  assertAbsent(html, [SECRET]);
});

test('sensitive な変数と output の値は、リソースの sensitive に出なくても伏せる', () => {
  const plan = planOf({
    planned: [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `${SECRET}-var canary-output-value` })],
    variables: { token: { value: `${SECRET}-var` } },
  });
  plan.configuration.root_module.variables = { token: { sensitive: true } };
  plan.planned_values.outputs = { out: { sensitive: true, value: 'canary-output-value' } };
  assertAbsent(htmlOf(plan).html, [`${SECRET}-var`, 'canary-output-value']);
});

test('変更前の値だけに出てくる output も伏せる', () => {
  const plan = planOf({ planned: [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: 'canary-old-output' })] });
  plan.output_changes = { out: { before: 'canary-old-output', after: 'x', before_sensitive: true, after_sensitive: true } };
  assertAbsent(htmlOf(plan).html, ['canary-old-output']);
});

const ssmOfType = (type, value) => val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', type, value }, { sensitive_values: { value: true } });
const queueNamed = (name) => val('aws_sqs_queue.q', 'aws_sqs_queue', { name });

test('暗号化しない SSM パラメータの値と同じ名前を、plan がほかで平文で書いていれば伏せない', () => {
  const { facts } = htmlOf(planOf({ planned: [ssmOfType('String', 'orders-queue'), queueNamed('orders-queue')] }));
  assert.equal(configValue(facts, 'aws_sqs_queue.q', 'name'), 'orders-queue');
});

test('暗号化しない SSM パラメータの値でも、plan がほかで平文で書いていなければ伏せる', () => {
  const { html } = htmlOf(planOf({ planned: [ssmOfType('String', SECRET), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `x ${SECRET}` })] }));
  assertAbsent(html, [SECRET]);
});

test('SecureString と、種類の分からない SSM パラメータの値は伏せる', () => {
  for (const type of ['SecureString', undefined]) {
    const { facts, html } = htmlOf(planOf({ planned: [ssmOfType(type, SECRET), queueNamed(SECRET)] }));
    assertAbsent(html, [SECRET]);
    assert.equal(configValue(facts, 'aws_sqs_queue.q', 'name'), '********');
  }
});

test('暗号化しない SSM パラメータでも、sensitive な変数から来た値は伏せる', () => {
  const plan = planOf({ planned: [ssmOfType('String', SECRET), queueNamed(SECRET)], variables: { token: { value: SECRET } } });
  plan.configuration.root_module.variables = { token: { sensitive: true } };
  assertAbsent(htmlOf(plan).html, [SECRET]);
});

test('jsonencode が行区切り文字（U+2028、U+2029）をエスケープした形でも伏せる', () => {
  const secret = 'canary\u2028line\u2029para-secret';
  const { html } = htmlOf(
    planOf({
      planned: [SSM(secret), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: 'token canary\\u2028line\\u2029para-secret end' })],
    }),
  );
  assertAbsent(html, ['para-secret']);
});

test('片方の値がもう片方の先頭でも、長い値の残りが出ない', () => {
  const { html } = htmlOf(
    planOf({
      planned: [
        SSM('canary'),
        val('aws_ssm_parameter.q', 'aws_ssm_parameter', { name: 'q', value: 'canary-long-remainder' }, { sensitive_values: { value: true } }),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: 'x canary-long-remainder' }),
      ],
    }),
  );
  assertAbsent(html, ['long-remainder']);
});

test('ソースのコード片で、途中に入った値や字下げされた複数行の値も伏せる', () => {
  const key = '-----BEGIN KEY-----\nbm90LWEtcmVhbC1rZXk\n-----END KEY-----\n';
  const code = 'resource "aws_ssm_parameter" "p" {\n  value = <<-EOT\n    -----BEGIN KEY-----\n    bm90LWEtcmVhbC1rZXk\n    -----END KEY-----\n  EOT\n  description = "x canary-part"\n}';
  const { html } = htmlOf(
    planOf({
      planned: [
        SSM(key),
        val('aws_ssm_parameter.q', 'aws_ssm_parameter', { name: 'q', value: 'canary-part' }, { sensitive_values: { value: true } }),
      ],
    }),
    { 'aws_ssm_parameter.p': { file: 'main.tf', line: 1, code } },
  );
  assertAbsent(html, ['bm90LWEtcmVhbC1rZXk', 'canary-part']);
});

test('sensitive な変数の ARN からアカウント ID を正本に出さない', () => {
  const plan = planOf({ planned: [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f' })], variables: { role: { value: 'arn:aws:iam::043210987654:role/deploy' } } });
  plan.configuration.root_module.variables = { role: { sensitive: true } };
  plan.configuration.provider_config.aws.expressions.assume_role = [{ role_arn: { references: ['var.role'] } }];
  assertAbsent(htmlOf(plan).html, ['043210987654']);
});

test('短い値は無関係な文字列を壊すので全体には当てず、その属性の場所でだけ伏せる', () => {
  const { facts, html } = htmlOf(
    planOf({
      planned: [
        val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', value: '1' }, { sensitive_values: { value: true } }),
        val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.1.0.0/16' }),
      ],
    }),
  );
  assert.equal(facts.resources.find((r) => r.id === 'aws_vpc.v').values.cidr, '10.1.0.0/16');
  assert.ok(html.includes('10.1.0.0/16'));
});

test('sensitive の値がスキーマの名前や判定の語彙と同じでも、構造と結果は変わらない', () => {
  const plan = (secret) =>
    planOf({
      planned: [
        val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', value: JSON.stringify({ key: secret }) }, { sensitive_values: { value: true } }),
        val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16', tags: { Name: 'v' } }),
        val('aws_subnet.s', 'aws_subnet', { cidr_block: '10.0.1.0/24', availability_zone: 'ap-northeast-1a' }),
        val('aws_lb.l', 'aws_lb', { name: 'l', internal: false, load_balancer_type: 'application', subnets: [] }),
      ],
    });
  const baseline = extractFacts(plan('canary-unrelated'));
  ['value', 'values', 'public', 'application', 'resolved', 'network'].forEach((secret) => {
    const { facts } = htmlOf(plan(secret));
    assert.deepEqual(facts.resources.map((r) => [r.id, r.type, r.exposure, r.variant]), baseline.resources.map((r) => [r.id, r.type, r.exposure, r.variant]));
    assert.deepEqual(Object.keys(facts.resources.find((r) => r.id === 'aws_subnet.s')), Object.keys(baseline.resources.find((r) => r.id === 'aws_subnet.s')));
    assert.deepEqual(facts.relations.map((r) => [r.type, r.basis]), baseline.relations.map((r) => [r.type, r.basis]));
  });
});

test('アドレスはコードの名前で、関係のつなぎ目なので変えない', () => {
  const { facts } = htmlOf(planOf({ planned: [SSM(SECRET), val(`aws_s3_bucket.${SECRET}`, 'aws_s3_bucket', { bucket: 'b', description: `see aws_s3_bucket.${SECRET}/x` })] }));
  const bucket = facts.resources.find((r) => r.type === 'aws_s3_bucket');
  assert.equal(bucket.id, `aws_s3_bucket.${SECRET}`);
  assert.ok(facts.configs[bucket.id]);
  assert.equal(configValue(facts, bucket.id, 'description'), 'see aws_s3_bucket.********/x');
});

test('1 語として現れたら伏せ、名前の一部は伏せない', () => {
  const { facts, html } = htmlOf(
    planOf({
      planned: [
        SSM('prod'),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'shop-prod-api', description: 'env prod', handler: 'postgres://u:prod@db' }),
      ],
    }),
  );
  const value = (key) => configValue(facts, 'aws_lambda_function.f', key);
  assert.equal(value('function_name'), 'shop-prod-api');
  assert.equal(value('description'), 'env ********');
  assert.equal(value('handler'), 'postgres://u:********@db');
  assert.ok(html.includes('shop-prod-api'));
});

test('語彙と同じ名前の属性に入った plan の値も伏せる（role、key など）', () => {
  const secret = 'hunter2-super-secret-password';
  const { facts, html } = htmlOf(
    planOf({
      planned: [
        SSM(secret),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', role: `arn:aws:iam::111111111111:role/${secret}`, type: `t ${secret}`, service: `s ${secret}`, exposure: `e ${secret}`, tags: { [secret]: 'x' }, config: { key: `k ${secret}`, via: `v ${secret}` } }),
      ],
    }),
  );
  assertAbsent(html, [secret]);
  assert.equal(configValue(facts, 'aws_lambda_function.f', 'role'), 'arn:aws:iam::111111111111:role/********');
});

test('sensitive の値が権限の範囲や端点の語彙と同じでも、判定に使う語彙は変わらない', () => {
  const grantPlan = (secret) => ({
    ...planOf({
      planned: [
        SSM(secret),
        val('aws_iam_role.r', 'aws_iam_role', { name: 'role-r', assume_role_policy: '{}' }),
        val('aws_iam_role_policy.p', 'aws_iam_role_policy', { name: 'p', role: 'role-r', policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }) }),
      ],
    }),
  });
  const shape = (facts) => facts.relations.filter((r) => r.type === 'grant').map((r) => [r.to, r.detail.scope]);
  const baseline = shape(extractFacts(grantPlan('canary-unrelated')));
  ['all', 'any', 'internet', 'preset', 'pattern', 'listed', 'unknown'].forEach((secret) => {
    assert.deepEqual(shape(extractFacts(grantPlan(secret))), baseline, secret);
  });
});

test('cidr と principal の端点は、語彙を残して値だけ伏せる', () => {
  const secret = '203.0.113.77/32';
  const plan = planOf({
    planned: [
      SSM(secret),
      val('aws_security_group.s', 'aws_security_group', { name: 's', ingress: [{ cidr_blocks: [secret], from_port: 443, to_port: 443, protocol: 'tcp', security_groups: [] }] }),
    ],
  });
  const relations = extractFacts(plan).relations.filter((r) => r.type === 'firewall-allow');
  relations.forEach((r) => assert.match(r.from, /^cidr:\*{8}$/));
});

test('定義済みの権限の名前に入った値も伏せる', () => {
  const plan = planOf({
    planned: [
      SSM(SECRET),
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_role_policy_attachment.m', 'aws_iam_role_policy_attachment', { policy_arn: `arn:aws:iam::aws:policy/${SECRET}` }),
    ],
  });
  plan.configuration.root_module.resources.find((r) => r.type === 'aws_iam_role_policy_attachment').expressions = { role: refs('aws_iam_role.r.name', 'aws_iam_role.r') };
  const { facts, html } = htmlOf(plan);
  assert.deepEqual(facts.relations.filter((r) => r.type === 'grant').map((r) => r.to), ['preset:********']);
  assertAbsent(html, [SECRET]);
});

const INFRA = new URL('../infra/', import.meta.url).pathname;
const INFRA_PLAN = JSON.parse(readFileSync(`${INFRA}plan.json`, 'utf8'));

function infraWithSecrets(secrets) {
  const plan = structuredClone(INFRA_PLAN);
  secrets.forEach((secret, i) => {
    const address = `aws_ssm_parameter.secret_${i}`;
    plan.configuration.root_module.resources.push(cfg(address, 'aws_ssm_parameter'));
    plan.planned_values.root_module.resources.push(val(address, 'aws_ssm_parameter', { name: `secret-${i}`, value: secret }, { sensitive_values: { value: true } }));
  });
  return factsOf(plan, { dir: INFRA });
}

test('語彙は残す: 公開の経路の via、全アドレスの CIDR、操作の名前、ポートのプロトコル', () => {
  const vocabulary = (facts) => facts.relations.filter((r) => !r.from.startsWith('aws_ssm_parameter.')).map((r) => [r.type, r.from, r.to, r.detail?.via, r.detail?.cidr, r.detail?.actions, r.detail?.ports]);
  const baseline = vocabulary(infraWithSecrets([]));
  const masked = infraWithSecrets(['network', '0.0.0.0/0', 'GetObject', 'tcp']);
  assert.deepEqual(vocabulary(masked), baseline);
  const internet = masked.relations.find((r) => r.type === 'internet-access');
  assert.equal(internet.detail.via, 'network');
  assert.ok(masked.relations.some((r) => r.from === 'cidr:0.0.0.0/0' && r.detail.cidr === '0.0.0.0/0' && r.detail.ports.protocol === 'tcp'));
  assert.ok(masked.relations.some((r) => r.type === 'grant' && r.detail.actions.includes('s3:GetObject')));
});

test('JSON の文字列の中に書かれた値も伏せる（引用符、jsonencode の & < >）', () => {
  ['ab"cd\\\\ef-canary', 'Kx9&mQ-2vLpZt'].forEach((secret) => {
    const written = JSON.stringify({ db_password: secret }).replaceAll('&', '\\u0026');
    const { html } = htmlOf(planOf({ planned: [SSM(secret), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', environment: [{ variables: { CFG: written } }] })] }));
    assert.ok(!html.includes('mQ-2vLpZt') && !html.includes('ef-canary'));
  });
});

test('複数行の値は、後ろに行が続いても、字下げされたコード片でも伏せる', () => {
  const pem = '-----BEGIN KEY-----\nbm90LWEtcmVhbC1rZXk0123456789\n-----END KEY-----\n';
  const code = `resource "aws_lambda_function" "f" {\n  user_data = <<-EOT\n    -----BEGIN KEY-----\n    bm90LWEtcmVhbC1rZXk0123456789\n    -----END KEY-----\n  EOT\n}`;
  const { html } = htmlOf(
    planOf({ planned: [SSM(pem), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `x\n${pem}EOF\n` })] }),
    { 'aws_lambda_function.f': { file: 'main.tf', line: 1, code } },
  );
  assertAbsent(html, ['bm90LWEtcmVhbC1rZXk0123456789']);
});

test('長い値でも落ちず、伏せる', () => {
  const secret = `canary${'Ab9'.repeat(12000)}`;
  const { html } = htmlOf(planOf({ planned: [SSM(secret), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `x ${secret} y` })] }));
  assertAbsent(html, ['canaryAb9']);
});

test('スタックをまとめても、スタックの sensitive な変数と output を伏せる', () => {
  const stack = (name, secret) => {
    const plan = planOf({ planned: [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: name, description: `${SECRET}-a ${SECRET}-b` })], variables: { token: { value: secret } } });
    plan.configuration.root_module.variables = { token: { sensitive: true } };
    return { name, plan };
  };
  const { plan, sources, ...scanned } = mergeStacks([stack('a', `${SECRET}-a`), stack('b', `${SECRET}-b`)]);
  const facts = extractFacts(plan, sources, scanned);
  assertAbsent(renderHtml(TEMPLATE, deriveModel(facts, evaluate(facts))), [SECRET]);
});

test('スタックをまとめても、sensitive な変数の ARN を provider の定数に写さない', () => {
  const arn = 'arn:aws:iam::043210987654:role/deploy';
  const stack = (name) => {
    const plan = planOf({ planned: [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: name })], variables: { role: { value: arn } } });
    plan.configuration.root_module.variables = { role: { sensitive: true } };
    plan.configuration.provider_config.aws.expressions.assume_role = [{ role_arn: { references: ['var.role'] } }];
    return { name, plan };
  };
  const { plan, sources, ...scanned } = mergeStacks([stack('a'), stack('b')]);
  const facts = extractFacts(plan, sources, scanned);
  assertAbsent(renderHtml(TEMPLATE, deriveModel(facts, evaluate(facts))), ['043210987654']);
});

test('sensitive の値が種類の名前と重なっても、種類の分類は変わらない', () => {
  const { facts } = htmlOf(
    planOf({
      planned: [
        val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', value: 'lambda' }, { sensitive_values: { value: true } }),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: 'lambda' }),
      ],
    }),
  );
  assert.equal(configValue(facts, addressOfType(facts, 'aws_lambda_function'), 'description'), '********');
});

const ACROSS_IAC = new URL('./fixtures/sensitive/', import.meta.url).pathname;
const PLAINTEXT_PASSWORD = 'Zq7Kx9Wm';

for (const file of readdirSync(ACROSS_IAC)) {
  test(`機密の属性に書いた平文を別の属性にも書いても、どの IaC でも正本と図に残さない: ${file}`, () => {
    const facts = factsOfPath(join(ACROSS_IAC, file), ACROSS_IAC);
    assert.ok(JSON.stringify(facts.resources).includes('"type"'));
    assertAbsent(JSON.stringify(facts), [PLAINTEXT_PASSWORD]);
    assertAbsent(JSON.stringify(deriveModel(facts, evaluate(facts))), [PLAINTEXT_PASSWORD]);
  });
}
