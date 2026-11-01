// PR #1 の 3 回目のレビューの指摘の回帰テスト。テンプレートは model/fixtures/review/fix3-sensitive/ の手書き（再現の入力をもとに小さくしたもの）。
// plan と export は、実際の出力の fixture の一部を書き換えた手書きの変種。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { indexPlan, UNKNOWN, valueAt } from '../plan.mjs';
import { readStack } from './load.mjs';
import { pulumi } from './pulumi/index.mjs';
import { recordsToPlan } from './pulumi/stack.mjs';
import { positions, setAt, valueOf } from './unread-invariant.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));
const json = (name) => JSON.parse(readFileSync(fixture(name), 'utf8'));
const review = (name) => fixture(`review/fix3-sensitive/${name}`);
const factsOfFile = (path) => {
  const { plan, sources, ...scanned } = readStack(path);
  return extractFacts(plan, sources, scanned);
};
const factsOfPlan = (doc) => extractFacts({ ...doc, generated_from: 'terraform show -json' }, {}, {});
const exposure = (facts, id) => facts.resources.find((r) => r.id === id)?.exposure;

/** plan の 1 つのリソースの属性を sensitive にする */
function hide(doc, address, mask) {
  doc.planned_values.root_module.resources.find((r) => r.address === address).sensitive_values = mask;
  doc.resource_changes.find((c) => c.address === address).change.after_sensitive = mask;
  return doc;
}

/** plan の 1 つのリソースの属性を、書かれた未確定の値にする */
function makeUnknown(doc, address, attr) {
  const change = doc.resource_changes.find((c) => c.address === address).change;
  delete doc.planned_values.root_module.resources.find((r) => r.address === address).values[attr];
  delete change.after[attr];
  change.after_unknown[attr] = true;
  doc.configuration.root_module.resources.find((r) => r.address === address).expressions[attr] = { references: ['var.x'] };
  return doc;
}

const secret = { '4dabf18193072939515e22adb298388d': '1b47061264138c4ac30d75fd1eb44270', ciphertext: 'v1:x' };

function pulumiWith(change) {
  const doc = json('pulumi/base/export.json');
  change(doc.deployment.resources);
  const { plan, sources } = pulumi.read({ doc });
  return extractFacts(plan, sources);
}

const setSecret = (resource, name) => {
  resource.inputs[name] = secret;
  resource.outputs[name] = secret;
};

// ---------- 伏せた値 ----------

test('伏せた値は判定では未確定と同じで、表示だけ (sensitive) になる', () => {
  const resource = { address: 'aws_db_instance.d', type: 'aws_db_instance', name: 'd', mode: 'managed' };
  const plan = {
    configuration: { root_module: { resources: [{ ...resource, expressions: {} }] } },
    planned_values: { root_module: { resources: [{ ...resource, values: { password: 'hunter22', publicly_accessible: true, none: null, list: ['a', 'b'], block: [{ open: 'x', closed: 'y' }] }, sensitive_values: { password: true, publicly_accessible: true, none: true, list: [true, false], block: [{ open: true }] } }] } },
    resource_changes: [],
  };
  const indexed = indexPlan(plan).get(resource.address);
  assert.equal(valueAt(indexed, 'password'), UNKNOWN);
  assert.equal(valueAt(indexed, 'publicly_accessible'), UNKNOWN);
  assert.equal(valueAt(indexed, 'list.0'), UNKNOWN);
  assert.equal(valueAt(indexed, 'list.1'), 'b');
  assert.equal(valueAt(indexed, 'block.0.open'), UNKNOWN);
  assert.equal(valueAt(indexed, 'block.0.closed'), 'y');
  assert.equal(valueAt(indexed, 'none'), null);
  assert.equal(JSON.stringify(indexed.values).includes('hunter22'), false);
  assert.equal(indexed.shown.values.password, '(sensitive)');
  assert.equal(indexed.shown.values.none, null);
});

test('設定の一覧の伏せた値は (sensitive) のまま出る', () => {
  const facts = factsOfFile(fixture('review/fix-cfn/paths.yml'));
  const environment = facts.resources.find((r) => r.id === 'aws_lambda_function.Fn2').settings.find((s) => s.label === '環境変数');
  assert.equal(environment.value, 'A = (sensitive)');
});

test('Terraform の sensitive の SG と公開の設定は unknown になる。詳細は (sensitive) のまま', () => {
  const doc = json('style/base/plan.json');
  hide(doc, 'aws_db_instance.d', { publicly_accessible: true });
  const open = factsOfPlan(doc);
  assert.equal(exposure(open, 'aws_db_instance.d'), 'unknown');
  assert.ok(open.configs['aws_db_instance.d'].config.some((entry) => entry.key === 'publicly_accessible' && entry.value === '(sensitive)'));
  const ingress = factsOfPlan(hide(json('style/base/plan.json'), 'aws_security_group.web', { ingress: true }));
  assert.equal(exposure(ingress, 'aws_instance.web'), 'unknown');
});

test('Pulumi の秘密は、SG、RDS、EC2、ポリシーのどれでも unknown になる', () => {
  const resource = (list, re) => list.find((r) => re.test(r.urn));
  const groups = (list) => list.filter((r) => /securityGroup:/.test(r.type));
  const cases = [
    ['aws_instance.web', (list) => groups(list).forEach((r) => setSecret(r, 'ingress'))],
    ['aws_instance.web', (list) => groups(list).forEach((r) => { r.inputs.ingress[0].cidrBlocks = [secret]; r.outputs.ingress[0].cidrBlocks = [secret]; })],
    ['aws_instance.web', (list) => groups(list).forEach((r) => { r.inputs.ingress[0].cidrBlocks = secret; r.outputs.ingress[0].cidrBlocks = secret; })],
    ['aws_db_instance.d', (list) => setSecret(resource(list, /rds\/instance/), 'publiclyAccessible')],
    ['aws_instance.web', (list) => setSecret(resource(list, /ec2\/instance/), 'associatePublicIpAddress')],
    ['aws_s3_bucket.b', (list) => setSecret(resource(list, /b-policy/), 'policy')],
  ];
  cases.forEach(([id, change]) => assert.equal(exposure(pulumiWith(change), id), 'unknown'));
});

test('Pulumi の秘密は式の定数にも入らない', () => {
  const urn = 'urn:pulumi:d::p::aws:rds/instance:Instance::d';
  const plan = recordsToPlan([{ urn, type: 'aws:rds/instance:Instance', custom: true, inputs: { publiclyAccessible: secret, vpcSecurityGroupIds: [secret, 'sg-1'] } }], { generatedFrom: 'test' });
  const { expressions } = plan.configuration.root_module.resources[0];
  assert.equal('constant_value' in expressions.publicly_accessible, false);
  assert.deepEqual(expressions.vpc_security_group_ids.constant_value, ['sg-1']);
});

test('GCP と Azure の sensitive の規則も unknown になる', () => {
  const gcp = hide(json('gcp/plan.json'), 'google_compute_firewall.ssh', { source_ranges: [true] });
  assert.equal(exposure(factsOfPlan(gcp), 'google_compute_instance.public'), 'unknown');
  const azure = hide(json('azure/plan.json'), 'azurerm_mssql_firewall_rule.open', { end_ip_address: true });
  assert.equal(exposure(factsOfPlan(azure), 'azurerm_mssql_server.open'), 'unknown');
});

test('Pulumi の秘密の subscriptionId で、サブスクリプションをまとめない', () => {
  const provider = (name) => ({ urn: `urn:pulumi:d::p::pulumi:providers:azure::${name}`, custom: true, id: name, type: 'pulumi:providers:azure', inputs: { subscriptionId: secret } });
  const account = (name, via) => ({ urn: `urn:pulumi:d::p::azure:storage/account:Account::${name}`, custom: true, id: name, type: 'azure:storage/account:Account', inputs: { name, resourceGroupName: 'r', location: 'japaneast' }, outputs: { id: name, name, resourceGroupName: 'r', location: 'japaneast' }, provider: `urn:pulumi:d::p::pulumi:providers:azure::${via}::${via}` });
  const doc = { version: 3, deployment: { resources: [provider('s1'), provider('s2'), account('a1', 's1'), account('a2', 's2')] } };
  const { plan, sources } = pulumi.read({ doc });
  const facts = extractFacts(plan, sources);
  const accounts = facts.resources.map((r) => r.account);
  assert.equal(new Set(accounts).size, 2);
  assert.equal(accounts.includes('(sensitive)'), false);
});

// ---------- ソース片の機密 ----------

test('CloudFormation のソース片は、名前が機密の値を YAML でも JSON でも伏せる', () => {
  const yaml = factsOfFile(review('leak.yaml'));
  const code = Object.values(yaml.sources).map((s) => s.code).join('\n');
  ['YamlEnvS3cret', 'YamlTokenS3cret', 'YamlEcsS3cret'].forEach((text) => assert.equal(code.includes(text), false, text));
  assert.ok(code.includes('DB_PASSWORD'));
  const serverless = factsOfFile(review('serverless'));
  const generated = JSON.stringify(serverless.sources);
  assert.equal(generated.includes('JsonEnvS3cret'), false);
  assert.ok(generated.includes('STAGE'));
});

// ---------- 落ちる入力 ----------

test('ブロックが 1 つの式でも落ちない。読める参照は線に残す', () => {
  const facts = factsOfFile(review('notif.yaml'));
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'aws_s3_bucket.B' && r.to === 'aws_lambda_function.Fn'));
});

test('Pulumi の秘密の routes で落ちず、結果が読める', () => {
  const facts = pulumiWith((list) => setSecret(list.find((r) => /routeTable:/.test(r.type)), 'routes'));
  assert.ok(['public', 'unknown'].includes(exposure(facts, 'aws_instance.web')));
});

test('GCP の firewall の protocol が未確定でも落ちず、unknown になる', () => {
  const doc = json('gcp/plan.json');
  const address = 'google_compute_firewall.ssh';
  const resource = doc.planned_values.root_module.resources.find((r) => r.address === address);
  const change = doc.resource_changes.find((c) => c.address === address).change;
  delete resource.values.allow[0].protocol;
  delete change.after.allow[0].protocol;
  change.after_unknown.allow = [{ protocol: true }];
  assert.equal(exposure(factsOfPlan(doc), 'google_compute_instance.public'), 'unknown');
});

// ---------- 読めない条件 ----------

test('読めない条件のリソースに由来する関係は inferred で、公開は弱めない', () => {
  const facts = factsOfFile(review('cond.yaml'));
  assert.equal(exposure(facts, 'aws_s3_bucket.B'), 'public');
  const access = facts.relations.find((r) => r.type === 'internet-access' && r.to === 'aws_s3_bucket.B');
  assert.equal(access.basis, 'inferred');
  assert.equal(access.rule, 'condition-unread');
});

// ---------- 書かれた未確定の値 ----------

test('書かれた未確定の associate_public_ip_address は unknown。書かれていなければサブネットの既定を読む', () => {
  const written = makeUnknown(json('style/base/plan.json'), 'aws_instance.web', 'associate_public_ip_address');
  assert.equal(exposure(factsOfPlan(written), 'aws_instance.web'), 'unknown');
  const unwritten = json('style/base/plan.json');
  makeUnknown(unwritten, 'aws_instance.web', 'associate_public_ip_address');
  delete unwritten.configuration.root_module.resources.find((r) => r.address === 'aws_instance.web').expressions.associate_public_ip_address;
  assert.notEqual(exposure(factsOfPlan(unwritten), 'aws_instance.web'), 'unknown');
});

test('Pulumi の preview の未確定の associatePublicIpAddress も unknown になる', () => {
  const unknown = '04da6b54-80e4-46f7-96ec-b56ff0331ba9';
  const facts = pulumiWith((list) => {
    const vm = list.find((r) => /ec2\/instance/.test(r.urn));
    vm.inputs.associatePublicIpAddress = unknown;
    vm.outputs.associatePublicIpAddress = unknown;
  });
  assert.equal(exposure(facts, 'aws_instance.web'), 'unknown');
});

// ---------- 付け先の読めないルール ----------

test('付け先の読めないルールがあれば、影響しうるリソースは unknown になる', () => {
  const facts = factsOfFile(review('owners.yaml'));
  ['aws_instance.Vm', 'aws_s3_bucket.Bucket', 'aws_sqs_queue.Queue', 'aws_sns_topic.Topic', 'aws_lambda_function.Fn'].forEach((id) => assert.equal(exposure(facts, id), 'unknown', id));
});

test('付け先の読めないポリシーは、どの主体にも付いているかもしれない権限として残す', () => {
  const facts = factsOfFile(review('owners.yaml'));
  const grant = facts.relations.find((r) => r.type === 'grant' && r.from === 'aws_iam_role.Role');
  assert.equal(grant.basis, 'inferred');
  assert.deepEqual(grant.detail.scope, { targets: 'unknown', actions: 'unknown' });
});

test('GCP の ACL の値が未確定なら、バケットは unknown になる', () => {
  const doc = json('gcp/deep/plan.json');
  const address = 'google_storage_bucket_acl.legacy';
  makeUnknown(doc, address, 'predefined_acl');
  assert.equal(exposure(factsOfPlan(doc), 'google_storage_bucket.legacy'), 'unknown');
});

// ---------- 全位置の回し方 ----------

test('positions は全位置を決まった順に返し、setAt と valueOf はそのパスを読み書きする', () => {
  const tree = { a: [1, { b: 2 }], c: 3 };
  const paths = [...positions(tree)];
  assert.deepEqual(paths, [['a'], ['a', 0], ['a', 1], ['a', 1, 'b'], ['c']]);
  assert.equal(valueOf(tree, ['a', 1, 'b']), 2);
  setAt(tree, ['a', 1, 'b'], undefined);
  setAt(tree, ['d', 0], true);
  assert.deepEqual(tree, { a: [1, {}], c: 3, d: [true] });
});
