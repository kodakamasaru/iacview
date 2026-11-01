// 権限の範囲: 無制限の操作と、管理ポリシーの範囲
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { managedPolicyScope, unrestrictedActions } from './grants.mjs';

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
