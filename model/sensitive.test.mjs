// plan の sensitive な値が、人に渡す HTML に残らないことを、IaC → 正本 → モデル → HTML の全経路で確かめる。
// 値は sensitive の属性の外（別の属性、タグ、ソース、変数、output）にも現れるので、経路ごとに印の文字列を仕込む。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from './extract/facts.mjs';
import { maskFacts } from './extract/mask.mjs';
import { maskText } from './extract/config.mjs';
import { mergeStacks } from './extract/iac/load.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { deriveModel } from './derive/model.mjs';
import { renderHtml, ICONS_SLOT, MODEL_SLOT } from './derive/html.mjs';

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

test('sensitive な文字列が別のリソースの主要な属性に入っていても残らない（attrs）', () => {
  const { facts, html } = htmlOf(
    planOf({
      planned: [
        SSM(SECRET),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `url postgres://u:${SECRET}@db` }),
      ],
    }),
  );
  assertAbsent(html, [SECRET]);
  assert.equal(facts.resources.find((r) => r.id === 'aws_lambda_function.f').attrs.description, 'url postgres://u:********@db');
});

test('タグの表示名、要約、関連する値にも残らない', () => {
  const { html } = htmlOf(
    planOf({
      planned: [
        SSM(SECRET),
        val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16', tags: { Name: `vpc-${SECRET}` } }),
        val('aws_db_instance.d', 'aws_db_instance', { identifier: 'd', engine: SECRET, engine_version: '16', instance_class: 'db.t3.micro', allocated_storage: 20 }),
        val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: `bucket-${SECRET}` }),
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

test('JSON の文字列に埋め込まれてエスケープされた値も伏せる', () => {
  const secret = 'pa"ss\\w0rd-canary';
  const escaped = JSON.stringify(secret).slice(1, -1);
  const { html } = htmlOf(
    planOf({
      planned: [SSM(secret), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: `x${escaped}y` })],
    }),
  );
  assertAbsent(html, [secret, escaped]);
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
  const code = 'resource "aws_ssm_parameter" "p" {\n  value = <<-EOT\n    -----BEGIN KEY-----\n    bm90LWEtcmVhbC1rZXk\n    -----END KEY-----\n  EOT\n  description = "x-canary-part"\n}';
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
  // 実際の plan で、JSON のシークレットの中の "value" が正本の values を書き換えて落ちた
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

test('ブロック名はコードの名前なので変えず、添字の値は関係のつなぎ目を保って伏せる', () => {
  const plan = planOf({
    planned: [SSM(SECRET), val(`aws_s3_bucket.${SECRET}`, 'aws_s3_bucket', { bucket: 'b', description: `aws_s3_bucket.${SECRET}-x` }), val(`aws_sqs_queue.q["${SECRET}"]`, 'aws_sqs_queue', { name: 'q' }), val('aws_sqs_queue.q["other"]', 'aws_sqs_queue', { name: 'r' })],
  });
  const { facts, html } = htmlOf(plan);
  const bucket = facts.resources.find((r) => r.type === 'aws_s3_bucket');
  assert.equal(bucket.id, `aws_s3_bucket.${SECRET}`);
  assert.equal(bucket.attrs.description, 'aws_s3_bucket.********-x');
  assert.ok(!html.includes(`["${SECRET}"]`));
  const queue = facts.resources.find((r) => r.id === 'aws_sqs_queue.q["********"]');
  assert.ok(queue);
  assert.ok(facts.configs[queue.id]);
  assert.ok(facts.configs['aws_sqs_queue.q["other"]']);
});

test('添字が同じ伏せ字になっても、アドレスは重ならない', () => {
  const { facts } = htmlOf(
    planOf({
      planned: [
        val('aws_ssm_parameter.a', 'aws_ssm_parameter', { name: 'a', value: 'canary-index-one' }, { sensitive_values: { value: true } }),
        val('aws_ssm_parameter.b', 'aws_ssm_parameter', { name: 'b', value: 'canary-index-two' }, { sensitive_values: { value: true } }),
        val('aws_sqs_queue.q["canary-index-one"]', 'aws_sqs_queue', { name: 'q1' }),
        val('aws_sqs_queue.q["canary-index-two"]', 'aws_sqs_queue', { name: 'q2' }),
      ],
    }),
  );
  const ids = facts.resources.filter((r) => r.type === 'aws_sqs_queue').map((r) => r.id);
  assert.equal(new Set(ids).size, 2);
  ids.forEach((id) => assert.ok(!id.includes('canary')));
});

test('語彙と同じ名前の属性に入った plan の値も伏せる（role、key など）', () => {
  const secret = 'hunter2-super-secret-password';
  const { facts, html } = htmlOf(
    planOf({
      planned: [
        SSM(secret),
        val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', role: `arn:aws:iam::111111111111:role/r-${secret}`, type: `t-${secret}`, service: `s-${secret}`, exposure: `e-${secret}`, tags: { [secret]: 'x' }, config: { key: `k-${secret}`, via: `v-${secret}` } }),
      ],
    }),
  );
  assertAbsent(html, [secret]);
  assert.equal(facts.resources.find((r) => r.id === 'aws_lambda_function.f').attrs.role, 'arn:aws:iam::111111111111:role/r-********');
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

test('経路の根拠のアドレスと、定義済みの権限の名前に入った値も伏せる', () => {
  const facts = extractFacts(planOf({ planned: [SSM(SECRET), val(`aws_route.r["${SECRET}"]`, 'aws_route', { destination_cidr_block: '0.0.0.0/0' })] }));
  assert.ok(!JSON.stringify(facts).includes(SECRET));
  const relation = { type: 'route', from: 'a', to: 'b', basis: 'declared', detail: { via: `aws_route.r["${SECRET}"]` }, evidence: [] };
  const preset = { ...relation, type: 'grant', to: `preset:projects/${SECRET}/roles/custom`, detail: {} };
  const masked = maskFacts({ schema: 's', meta: { accounts: {} }, resources: [], relations: [relation, preset], sources: {}, sourceAliases: {}, configs: {} }, [SECRET], [`aws_route.r["${SECRET}"]`]);
  assert.ok(!JSON.stringify(masked).includes(SECRET));
  assert.equal(masked.relations[1].to, 'preset:projects/********/roles/custom');
});

test('語彙は残す: 公開の経路の via、全アドレスの CIDR、操作の名前', () => {
  const relation = (extra) => ({ type: 't', from: 'a', to: 'b', basis: 'resolved', evidence: [], ...extra });
  const facts = { schema: 's', meta: { accounts: {} }, resources: [], sources: {}, sourceAliases: {}, configs: {}, relations: [relation({ detail: { via: 'network' } }), relation({ from: 'cidr:0.0.0.0/0', detail: { cidr: '0.0.0.0/0' } }), relation({ detail: { actions: ['s3:GetObject', '*', 'note Get'] } })] };
  const masked = maskFacts(facts, ['network', '0.0.0.0/0', 'Get', 's3:'], []);
  assert.equal(masked.relations[0].detail.via, 'network');
  assert.equal(masked.relations[1].from, 'cidr:0.0.0.0/0');
  assert.equal(masked.relations[1].detail.cidr, '0.0.0.0/0');
  assert.deepEqual(masked.relations[2].detail.actions, ['s3:GetObject', '*', 'note ********']);
});

test('] を含む添字のキーも伏せる', () => {
  const key = 'hunter2]topsecret';
  const { facts } = htmlOf(planOf({ planned: [SSM(key), val(`aws_sqs_queue.q["${key}"]`, 'aws_sqs_queue', { name: 'q' })] }));
  assert.ok(!JSON.stringify(facts).includes('topsecret'));
});

test('伏せて同じ形になった添字のルールは、別のルールのまま', () => {
  const masked = maskFacts(
    { schema: 's', meta: { accounts: {} }, resources: [], sources: {}, sourceAliases: {}, configs: {}, relations: ['canary-one', 'canary-two'].map((k) => ({ id: `r:${k}`, type: 'firewall-allow', from: 'cidr:10.0.0.0/8', to: `s["${k}"]`, basis: 'declared', evidence: [], detail: { rule: `s["${k}"]#0` } })) },
    ['canary-one', 'canary-two'],
    ['s["canary-one"]', 's["canary-two"]'],
  );
  const [a, b] = masked.relations;
  assert.notEqual(a.detail.rule, b.detail.rule);
  assert.equal(a.detail.rule.replace(/#0$/, ''), a.to);
  assert.equal(b.detail.rule.replace(/#0$/, ''), b.to);
});

test('jsonencode の \\u0026 の形で書かれた値も伏せる', () => {
  const secret = 'pa&ss<word-canary';
  const { html } = htmlOf(planOf({ planned: [SSM(secret), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: 'x pa\\u0026ss\\u003cword-canary' })] }));
  assert.ok(!html.includes('word-canary'));
});

test('巨大な秘密の一覧でも落ちない', () => {
  const secrets = Array.from({ length: 300000 }, (_, i) => `canary-line-${i}-${'x'.repeat(40)}`);
  assert.equal(maskText(`a ${secrets[299999]} b`, secrets), 'a ******** b');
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
  assert.equal(facts.resources.find((r) => r.type === 'aws_lambda_function').attrs.description, '********');
});
