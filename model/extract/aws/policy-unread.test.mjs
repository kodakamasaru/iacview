// 許可の範囲が書かれた値から決まらない書き方（NotResource、NotPrincipal、NotAction、Principal: { AWS: [*] }）を、
// どの IaC でも同じ事実にする。plan は手書きの中間形、Pulumi は手書きの状態ファイル。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractFacts } from '../facts.mjs';
import { reference, toPlan } from '../iac/intermediate.mjs';
import { readStack } from '../iac/load.mjs';

const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const scopes = (facts) => facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();
const factsOf = (resources, sources = {}) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), sources);

/** JSON の文字列のポリシー（jsonencode、Pulumi の値） */
const rolePolicy = (statement) => ({ type: 'aws_iam_role_policy', name: 'p', values: { policy: JSON.stringify({ Statement: [statement] }) }, expressions: { role: reference('aws_iam_role.r') } });
const bucketPolicy = (statement) => ({ type: 'aws_s3_bucket_policy', name: 'p', values: { policy: JSON.stringify({ Statement: [statement] }) }, expressions: { bucket: reference('aws_s3_bucket.b') } });

test('手書き plan（確定した JSON）: NotResource は除く対象つきの全リソース、NotAction は操作 unknown、AWS の配列の * は公開', () => {
  assert.deepEqual(scopes(factsOf([bucket, role, rolePolicy({ Effect: 'Allow', Action: 's3:*', NotResource: 'arn:aws:s3:::x' })])), ['any:* all/all']);
  assert.deepEqual(scopes(factsOf([bucket, role, rolePolicy({ Effect: 'Allow', NotAction: 'iam:*', Resource: '*' })])), ['any:* all/unknown']);
  const exposureOf = (statement) => factsOf([bucket, bucketPolicy(statement)]).resources.find((r) => r.id === 'aws_s3_bucket.b').exposure;
  assert.equal(exposureOf({ Effect: 'Allow', Principal: { AWS: ['arn:aws:iam::1:root', '*'] }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::data/*' }), 'public');
  assert.equal(exposureOf({ Effect: 'Allow', NotPrincipal: { AWS: 'arn:aws:iam::1:root' }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::data/*' }), 'unknown');
  assert.equal(exposureOf({ Effect: 'Deny', NotPrincipal: { AWS: 'arn:aws:iam::1:root' }, Action: 's3:*', Resource: '*' }), undefined);
});

/** data "aws_iam_policy_document"（json が apply まで決まらない） */
const pendingDocument = (statement) => ({ type: 'aws_iam_policy_document', name: 'd', mode: 'data', unknown: { json: true }, expressions: { statement: [statement] } });
const usesDocument = (type, owner) => ({ type, name: 'p', unknown: { policy: true }, expressions: { policy: reference('data.aws_iam_policy_document.d.json'), ...owner } });

test('手書き plan（aws_iam_policy_document）: not_resources、not_actions、not_principals、effect = Deny', () => {
  const grants = (statement) => scopes(factsOf([bucket, role, pendingDocument(statement), usesDocument('aws_iam_role_policy', { role: reference('aws_iam_role.r') })]));
  assert.deepEqual(grants({ actions: { constant_value: ['s3:*'] }, not_resources: { constant_value: ['arn:aws:s3:::x'] } }), ['any:* all/all']);
  assert.deepEqual(grants({ not_actions: { constant_value: ['iam:*'] }, resources: { constant_value: ['*'] } }), ['any:* all/unknown']);
  assert.deepEqual(grants({ effect: { constant_value: 'Deny' }, actions: { constant_value: ['s3:*'] }, resources: reference('aws_s3_bucket.b') }), []);
  const exposed = factsOf([bucket, pendingDocument({ not_principals: [{ type: { constant_value: 'AWS' }, identifiers: { constant_value: ['x'] } }], actions: { constant_value: ['s3:*'] }, resources: reference('aws_s3_bucket.b') }), usesDocument('aws_s3_bucket_policy', { bucket: reference('aws_s3_bucket.b') })]);
  assert.equal(exposed.resources.find((r) => r.id === 'aws_s3_bucket.b').exposure, 'unknown');
});

test('手書き plan（aws_iam_policy_document）: 確定した JSON があれば、変数の式を未読にしない', () => {
  const document = { type: 'aws_iam_policy_document', name: 'd', mode: 'data', values: { json: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: 's3:*', Resource: 'arn:aws:s3:::data' }] }) }, expressions: { statement: [{ actions: { constant_value: ['s3:*'] }, resources: reference('var.buckets') }] } };
  const facts = factsOf([bucket, role, document, { type: 'aws_iam_role_policy', name: 'p', values: { policy: document.values.json }, expressions: { role: reference('aws_iam_role.r'), policy: reference('data.aws_iam_policy_document.d.json') } }]);
  assert.deepEqual(scopes(facts), ['aws_s3_bucket.b listed/all']);
});

test('手書き plan（値が未確定の JSON をソースから読む）: Not の書き方を操作や対象と取り違えない', () => {
  const unknownPolicy = (type, owner) => ({ type, name: 'p', unknown: { policy: true }, expressions: { policy: reference('aws_s3_bucket.b.arn'), ...owner } });
  const code = (body) => ({ code: `resource "x" "p" {\n  policy = jsonencode({\n    Statement = [{\n      ${body}\n    }]\n  })\n}` });
  const grants = (body) => scopes(factsOf([bucket, role, unknownPolicy('aws_iam_role_policy', { role: reference('aws_iam_role.r') })], { 'aws_iam_role_policy.p': code(body) }));
  assert.deepEqual(grants('NotAction = "iam:*"\n      Resource = "*"'), ['any:* all/unknown']);
  assert.deepEqual(grants('Action = ["s3:GetObject"]\n      NotResource = aws_s3_bucket.b.arn'), ['any:* unknown/listed', 'aws_s3_bucket.b listed/listed']);
  const exposure = (body) => factsOf([bucket, unknownPolicy('aws_s3_bucket_policy', { bucket: reference('aws_s3_bucket.b') })], { 'aws_s3_bucket_policy.p': code(body) }).resources.find((r) => r.id === 'aws_s3_bucket.b').exposure;
  assert.equal(exposure('Principal = { AWS = ["*"] }\n      Action = "s3:GetObject"\n      Resource = aws_s3_bucket.b.arn'), 'public');
  assert.equal(exposure('NotPrincipal = { AWS = "arn:aws:iam::1:root" }\n      Action = "s3:GetObject"\n      Resource = aws_s3_bucket.b.arn'), 'unknown');
});

test('手書きの Pulumi の状態: 同じ読み方になる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-policy-'));
  try {
    const path = join(dir, 'state.json');
    const resource = (type, name, inputs, id = name) => ({ urn: `urn:pulumi:d::p::${type}::${name}`, type, custom: true, id, inputs, outputs: inputs });
    const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { AWS: ['*'] }, Action: 's3:GetObject', Resource: 'arn:aws:s3:::data/*' }] });
    const provider = { urn: 'urn:pulumi:d::p::pulumi:providers:aws::default', type: 'pulumi:providers:aws', custom: true, id: 'x', inputs: { region: 'us-east-1' }, outputs: {} };
    const resources = [provider, resource('aws:s3/bucket:Bucket', 'b', { bucket: 'data' }, 'data'), resource('aws:s3/bucketPolicy:BucketPolicy', 'p', { bucket: 'data', policy })];
    resources[2].propertyDependencies = { bucket: [resources[1].urn] };
    writeFileSync(path, JSON.stringify({ version: 3, deployment: { manifest: { version: '3' }, resources } }));
    const { plan, sources, ...rest } = readStack(path);
    const facts = extractFacts(plan, sources, rest);
    assert.equal(facts.resources.find((r) => r.type === 'aws_s3_bucket').exposure, 'public');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
