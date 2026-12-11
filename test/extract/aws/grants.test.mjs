import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../model/extract/iac/intermediate.mjs';

const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const table = { type: 'aws_dynamodb_table', name: 't', values: { name: 'orders' } };
const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const rolePolicy = (statements) => ({ type: 'aws_iam_role_policy', name: 'p', values: { policy: JSON.stringify({ Statement: statements }) }, expressions: { role: reference('aws_iam_role.r') } });
const attachment = (name) => ({ type: 'aws_iam_role_policy_attachment', name: 'a', values: { policy_arn: `arn:aws:iam::aws:policy/${name}` }, expressions: { role: reference('aws_iam_role.r') } });
const allow = (Action, Resource = '*') => ({ Effect: 'Allow', Action, Resource });
const grantsOf = (resources) => extractFacts(toPlan({ resources: [bucket, table, role, ...resources], generatedFrom: 'test' }), {}).relations.filter((r) => r.type === 'grant');
const scopeTo = (statement, to) => grantsOf([rolePolicy([statement])]).find((g) => g.to === to).detail.scope;
const managed = (name) => grantsOf([attachment(name)])[0].detail;

test('対象の範囲: * そのものは all、* を含むリソースは pattern、それ以外は listed', () => {
  assert.equal(scopeTo(allow('s3:GetObject'), 'any:*').targets, 'all');
  assert.equal(scopeTo(allow('s3:GetObject', 'arn:aws:s3:::data/*'), 'aws_s3_bucket.b').targets, 'pattern');
  assert.equal(scopeTo(allow('dynamodb:GetItem', 'arn:aws:dynamodb:us-east-1:111122223333:table/order*'), 'aws_dynamodb_table.t').targets, 'pattern');
  assert.equal(scopeTo(allow('s3:GetObject', 'arn:aws:s3:::data'), 'aws_s3_bucket.b').targets, 'listed');
});

test('操作の範囲: * と s3:* は all、s3:Get* は pattern、列挙は listed', () => {
  const actionsOf = (Action) => scopeTo(allow(Action), 'any:*').actions;
  assert.equal(actionsOf('*'), 'all');
  assert.equal(actionsOf(['s3:GetObject', 's3:*']), 'all');
  assert.equal(actionsOf('s3:Get*'), 'pattern');
  assert.equal(actionsOf('s3:GetObject'), 'listed');
});

test('基本の実行権限も絞り込まずに範囲を記録する', () => {
  assert.deepEqual(scopeTo(allow('logs:PutLogEvents'), 'any:*'), { targets: 'all', actions: 'listed' });
  assert.deepEqual(scopeTo(allow('ec2:*'), 'any:*'), { targets: 'all', actions: 'all' });
});

test('管理ポリシーは中身が読めないので unknown。AdministratorAccess だけ全権限と決まっている', () => {
  assert.deepEqual(managed('AdministratorAccess').scope, { targets: 'all', actions: 'all' });
  assert.deepEqual(managed('AmazonS3FullAccess').scope, { targets: 'unknown', actions: 'unknown' });
  assert.deepEqual(managed('AmazonS3ReadOnlyAccess').services, ['s3']);
  assert.equal(managed('AWSLambdaBasicExecutionRole').known, true);
  assert.equal(managed('SomethingCustomByAws').known, false);
});

test('操作の種類は動詞から決め、読めない動詞は unknown にする', () => {
  const { operations, operationsBasis } = grantsOf([rolePolicy([allow(['s3:GetObject', 's3:PutObject', 'lambda:InvokeFunction', 'iam:PassRole', 's3:*', 's3:Frobnicate'])])])[0].detail;
  assert.deepEqual(Object.values(operations), ['read', 'write', 'invoke', 'permission', 'all', 'unknown']);
  assert.equal(operationsBasis, 'inferred');
  assert.deepEqual(Object.values(grantsOf([rolePolicy([allow(['codestar-connections:UseConnection', 'x:UserDefined'])])])[0].detail.operations), ['invoke', 'unknown']);
});

test('サービスを動かすための管理ポリシーは、用途の分かる権限になる', () => {
  assert.equal(managed('AmazonEKSClusterPolicy').access, 'service');
  assert.equal(managed('UnknownPolicy').access, undefined);
});
