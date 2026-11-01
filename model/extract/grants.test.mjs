// 権限の範囲: 無制限の操作と、管理ポリシーの範囲
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { managedPolicyScope, unrestrictedActions } from './grants.mjs';
import { extractFacts } from './facts.mjs';

test('Resource: * では基本の実行権限を除く全操作を、無制限として読む', () => {
  assert.deepEqual(unrestrictedActions('any:*', ['s3:GetObject', 'logs:PutLogEvents', '*']), [
    { service: 's3', action: 's3:GetObject' },
    { service: '*', action: '*' },
  ]);
});

test('個別のリソースでは、操作が * のものだけを無制限として読む', () => {
  assert.deepEqual(unrestrictedActions('aws_s3_bucket.b', ['s3:GetObject', 's3:Get*', 's3:*']), [{ service: 's3', action: 's3:*' }]);
});

test('全リソースが対象の管理ポリシーは範囲を返し、基本のポリシーと知らないポリシーは範囲なしにする', () => {
  assert.deepEqual(managedPolicyScope('AmazonS3ReadOnlyAccess'), { scope: { service: 's3', access: 'read' }, known: true });
  assert.deepEqual(managedPolicyScope('AWSLambdaBasicExecutionRole'), { scope: null, known: true });
  assert.deepEqual(managedPolicyScope('SomethingCustomByAws'), { scope: null, known: false });
});

test('Resource の式に出てくるだけの参照は、許可の行き先にしない', () => {
  const ref = (address) => ({ references: [`${address}.arn`, address] });
  const managed = (address, expressions, values = {}) => {
    const [type, name] = address.split('.');
    return { cfg: { address, type, name, mode: 'managed', expressions }, val: { address, type, name, mode: 'managed', values } };
  };
  const doc = {
    cfg: {
      address: 'data.aws_iam_policy_document.d',
      type: 'aws_iam_policy_document',
      name: 'd',
      mode: 'data',
      expressions: { statement: [{ actions: { constant_value: ['s3:PutObject'] }, resources: { references: ['aws_s3_bucket.b.arn', 'aws_s3_bucket.b', 'aws_s3_bucket_policy.p.id', 'aws_s3_bucket_policy.p', 'data.aws_caller_identity.me.account_id', 'data.aws_caller_identity.me'] } }] },
    },
    val: { address: 'data.aws_iam_policy_document.d', type: 'aws_iam_policy_document', name: 'd', mode: 'data', values: {} },
  };
  const identity = { cfg: { address: 'data.aws_caller_identity.me', type: 'aws_caller_identity', name: 'me', mode: 'data', expressions: {} }, val: { address: 'data.aws_caller_identity.me', type: 'aws_caller_identity', name: 'me', mode: 'data', values: {} } };
  const resources = [
    managed('aws_iam_role.r', {}),
    managed('aws_s3_bucket.b', {}, { bucket: 'b' }),
    managed('aws_s3_bucket_policy.p', { bucket: ref('aws_s3_bucket.b') }),
    managed('aws_iam_role_policy.x', { role: ref('aws_iam_role.r'), policy: { references: ['data.aws_iam_policy_document.d.json', 'data.aws_iam_policy_document.d'] } }),
    doc,
    identity,
  ];
  const facts = extractFacts({ configuration: { root_module: { resources: resources.map((r) => r.cfg) } }, planned_values: { root_module: { resources: resources.map((r) => r.val) } } });
  assert.deepEqual(facts.relations.filter((r) => r.type === 'allow').map((r) => r.to), ['aws_s3_bucket.b']);
});
