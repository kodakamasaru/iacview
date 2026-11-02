// for_each / count のモジュールの中の x[0] の参照と、入力の中のリソースに合わない ARN の権限。
// 実 plan は model/fixtures/review/fix6-aws/tf（terraform plan の出力と、そのソース）。ほかは手書きと明記する。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deriveModel } from '../../derive/model.mjs';
import { evaluate } from '../../evaluate/evaluate.mjs';
import { extractFacts } from '../facts.mjs';
import { reference, toPlan } from '../iac/intermediate.mjs';
import { PLAN_MUTATIONS, planPositions } from '../iac/plan-positions.mjs';
import { terraform } from '../iac/terraform.mjs';
import { checkAll } from '../iac/unread-invariant.mjs';

const dir = fileURLToPath(new URL('../../fixtures/review/fix6-aws/tf', import.meta.url));
const doc = () => JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8'));
const read = (source) => (input) => {
  const { plan, sources, ...scanned } = terraform.read({ doc: input, dir: source });
  return extractFacts(plan, sources, scanned);
};
const exposure = (facts, id) => facts.resources.find((r) => r.id === id)?.exposure;
const grants = (facts, from) => facts.relations.filter((r) => r.type === 'grant' && r.from === from).map((r) => `${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();
const relations = (facts, type, from) => facts.relations.filter((r) => r.type === type && r.from === from).map((r) => r.to);

for (const [label, source] of [['ソース付き', dir], ['ソースなし', undefined]]) {
  test(`実 plan（${label}）: モジュールのキーごとに、同じインスタンスの中の相手を指す`, () => {
    const facts = read(source)(doc());
    assert.equal(exposure(facts, 'module.db["a"].aws_rds_cluster.this[0]'), 'public');
    assert.equal(exposure(facts, 'module.db["b"].aws_rds_cluster.this[0]'), 'private');
    assert.deepEqual(relations(facts, 'in-firewall', 'module.db["b"].aws_rds_cluster.this[0]'), ['module.db["b"].aws_security_group.this[0]']);
    assert.equal(exposure(facts, 'module.bucket["a"].aws_s3_bucket.this[0]'), 'public');
    assert.equal(exposure(facts, 'module.bucket["b"].aws_s3_bucket.this[0]'), undefined);
    assert.equal(exposure(facts, 'module.counted[0].aws_s3_bucket.this[0]'), 'public');
    assert.equal(exposure(facts, 'module.counted[1].aws_s3_bucket.this[0]'), undefined);
  });

  test(`実 plan（${label}）: 入れ子のモジュールでも、キーの違う親の相手と混ざらない`, () => {
    const facts = read(source)(doc());
    assert.equal(exposure(facts, 'module.outer["a"].module.inner[0].aws_instance.this[0]'), 'public');
    assert.equal(exposure(facts, 'module.outer["b"].module.inner[0].aws_instance.this[0]'), 'private');
    assert.deepEqual(relations(facts, 'in-firewall', 'module.outer["b"].module.inner[0].aws_instance.this[0]'), ['module.outer["b"].module.inner[0].aws_security_group.this[0]']);
  });

  test(`実 plan（${label}）: 管理ポリシーは同じキーの付け先のものだけ`, () => {
    const facts = read(source)(doc());
    const of = (key) => grants(facts, `module.role["${key}"].aws_iam_role.this[0]`);
    assert.ok(of('a').includes('preset:AdministratorAccess all/all'));
    assert.ok(of('b').includes('preset:ReadOnlyAccess unknown/unknown'));
    assert.ok(!of('b').some((g) => g.includes('AdministratorAccess') || g.includes('未確定') || g.includes('module.role["a"]')));
  });
}

test('実 plan（ソース付き）: 値が未確定のポリシーの x[0] を、モジュールのインスタンスの中で読む', () => {
  assert.deepEqual(grants(read(dir)(doc()), 'module.role["b"].aws_iam_role.this[0]'), ['module.role["b"].aws_sqs_queue.this[0] listed/listed', 'preset:ReadOnlyAccess unknown/unknown']);
});

test('実 plan（ソース付き）: 入力に無い ARN の Allow を外の対象に残す。Deny は残さない', () => {
  assert.deepEqual(grants(read(dir)(doc()), 'aws_iam_role.app'), [
    'aws_s3_bucket.own listed/listed',
    'aws_s3_bucket.own listed/listed',
    'aws_s3_bucket.own pattern/listed',
    'external:arn:aws:dynamodb:us-east-1:222222222222:table/other listed/listed',
    'external:arn:aws:iam::111111111111:role/admin listed/listed',
    'external:arn:aws:kms:us-east-1:222222222222:key/abc listed/listed',
    'external:arn:aws:logs:us-east-1:222222222222:log-group:shared:* pattern/all',
    'external:arn:aws:s3:::partner/* pattern/listed',
    'external:arn:aws:sqs:us-east-1:222222222222:jobs listed/listed',
  ]);
});

test('実 plan（ソース付き）: 値から読んだ外の対象は resolved、ソースから読んだものは inferred', () => {
  const basis = (to) => read(dir)(doc()).relations.find((r) => r.to === to).basis;
  assert.equal(basis('external:arn:aws:iam::111111111111:role/admin'), 'resolved');
  assert.equal(basis('external:arn:aws:s3:::partner/*'), 'inferred');
});

test('実 plan: 評価器は変更なしで外の対象の範囲を読み、表示器は線にせず詳細パネルに出す', () => {
  const facts = read(dir)(doc());
  const findings = evaluate(facts);
  assert.ok(findings.find((f) => f.rule === 'broad-permission' && f.target === 'aws_iam_role.app')?.message.includes('logs:*'));
  const model = deriveModel(facts, findings);
  assert.ok(!Object.values(model.views).some((view) => view.edges.some((e) => e.target.startsWith('external:')) || view.nodes.some((id) => id.startsWith('external:'))));
  assert.ok(!model.nodes.some((n) => n.id.startsWith('external:')));
  const row = model.nodes.find((n) => n.id === 'aws_iam_role.app').settings.find((s) => s.label === '外部の対象');
  assert.ok(row.items.includes('arn:aws:iam::111111111111:role/admin'));
  assert.ok(row.items.includes('arn:aws:s3:::partner/*'));
});

// 文字列と参照を混ぜた resources の文字列だけを読めなくした位置。定数は未確定にならず、実際の plan には現れない形
const IMPOSSIBLE = /data\.aws_iam_policy_document\.pending\.statement\.0\.resources(\.0)?: aws_iam_role\.app → external:arn:aws:kms/;

for (const [label, source] of [['ソース付き', dir], ['ソースなし', undefined]]) {
  for (const kind of Object.keys(PLAN_MUTATIONS)) {
    test(`実 plan（${label}）の全位置を ${kind} に変えても、落ちず、弱まらない`, () => {
      const input = doc();
      const { count, problems } = checkAll(read(source)(input), planPositions(input, kind, read(source)), { targets: true });
      assert.ok(count > 200);
      assert.deepEqual(problems.filter((problem) => !IMPOSSIBLE.test(problem)), []);
    });
  }
}

const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const rolePolicy = (statements) => ({ type: 'aws_iam_role_policy', name: 'p', values: { policy: JSON.stringify({ Statement: statements }) }, expressions: { role: reference('aws_iam_role.r') } });
const factsOf = (...resources) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), {});

test('手書き plan: * とノードに合う ARN は外の対象にしない。一致しないものだけを残す', () => {
  const facts = factsOf(role, bucket, rolePolicy([{ Effect: 'Allow', Action: 's3:GetObject', Resource: ['*', 'arn:aws:s3:::data/*', 'arn:aws:s3:::other/*'] }]));
  assert.deepEqual(grants(facts, 'aws_iam_role.r'), ['any:* all/listed', 'aws_s3_bucket.b pattern/listed', 'external:arn:aws:s3:::other/* pattern/listed']);
});

test('手書き plan: ARN の形でない文字列も外の対象に残し、文字列でない Resource は読めない対象にする', () => {
  assert.deepEqual(grants(factsOf(role, rolePolicy([{ Effect: 'Allow', Action: 's3:GetObject', Resource: 'not-an-arn' }])), 'aws_iam_role.r'), ['external:not-an-arn listed/listed']);
  assert.deepEqual(grants(factsOf(role, rolePolicy([{ Effect: 'Allow', Action: 's3:GetObject', Resource: [{ Ref: 'x' }] }])), 'aws_iam_role.r'), ['any:* unknown/listed']);
});

test('手書き plan: 入口の印だけの Resource（?、?/*）は外の対象にせず、読めない対象にする', () => {
  assert.deepEqual(grants(factsOf(role, rolePolicy([{ Effect: 'Allow', Action: 's3:GetObject', Resource: ['?', '?/*'] }])), 'aws_iam_role.r'), ['any:* unknown/listed']);
  const cloudformation = { type: 'aws_iam_policy_document', name: 'd', mode: 'data', unknown: { json: true }, expressions: { statement: [{ actions: { constant_value: ['s3:GetObject'] }, resources: { references: [], constant_value: ['?'] } }] } };
  const policy = { type: 'aws_iam_role_policy', name: 'p', unknown: { policy: true }, expressions: { policy: reference('data.aws_iam_policy_document.d.json'), role: reference('aws_iam_role.r') } };
  assert.deepEqual(grants(factsOf(role, cloudformation, policy), 'aws_iam_role.r'), ['any:* unknown/listed']);
});

test('手書き plan: リソースベースポリシーの Resource は権限の対象にしない', () => {
  const policy = { type: 'aws_s3_bucket_policy', name: 'p', values: { policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::1:root' }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::other/*' }] }) }, expressions: { bucket: reference('aws_s3_bucket.b') } };
  assert.deepEqual(factsOf(bucket, policy).relations.filter((r) => r.type === 'grant'), []);
});

test('手書き plan: sensitive の文字列は外の対象でも伏せる', () => {
  const secret = { type: 'aws_ssm_parameter', name: 's', values: { value: 'hunter2-secret' }, sensitive: { value: true } };
  const facts = factsOf(role, secret, rolePolicy([{ Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::hunter2-secret/*' }]));
  assert.ok(!JSON.stringify(facts).includes('hunter2-secret'));
});

test('手書き plan: インスタンスの見つからないクラスターは、非公開と言わない', () => {
  const cluster = { type: 'aws_rds_cluster', name: 'c', values: { cluster_identifier: 'c' }, expressions: { vpc_security_group_ids: reference('aws_security_group.g.id') } };
  const sg = { type: 'aws_security_group', name: 'g', values: { ingress: [{ from_port: 5432, to_port: 5432, protocol: 'tcp', cidr_blocks: ['0.0.0.0/0'] }] } };
  assert.equal(factsOf(cluster, sg).resources.find((r) => r.id === 'aws_rds_cluster.c').exposure, 'unknown');
});
