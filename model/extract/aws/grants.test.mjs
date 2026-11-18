// 権限の範囲: * の書き方をそのまま all / pattern / listed にする。サービスの意味は解釈しない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grantDetail, operationsOf } from './grants.mjs';

const scopeOf = (target, actions, patterned = false) => grantDetail({ target, actions, patterned }).scope;

test('対象の範囲: * そのものは all、* を含む文字列は pattern、それ以外は listed', () => {
  assert.equal(scopeOf('any:*', ['s3:GetObject']).targets, 'all');
  assert.equal(scopeOf('aws_s3_bucket.b', ['s3:GetObject'], true).targets, 'pattern');
  assert.equal(scopeOf('aws_dynamodb_table.t', ['dynamodb:GetItem'], true).targets, 'pattern');
  assert.equal(scopeOf('aws_s3_bucket.b', ['s3:GetObject']).targets, 'listed');
});

test('操作の範囲: * と s3:* は all、s3:Get* は pattern、書かれていなければ unknown', () => {
  assert.equal(scopeOf('x', ['*']).actions, 'all');
  assert.equal(scopeOf('x', ['s3:GetObject', 's3:*']).actions, 'all');
  assert.equal(scopeOf('x', ['s3:Get*']).actions, 'pattern');
  assert.equal(scopeOf('x', ['s3:GetObject']).actions, 'listed');
  assert.equal(scopeOf('x', []).actions, 'unknown');
});

test('基本の実行権限も絞り込まずに範囲を記録する', () => {
  assert.deepEqual(scopeOf('any:*', ['logs:PutLogEvents']), { targets: 'all', actions: 'listed' });
  assert.deepEqual(scopeOf('any:*', ['ec2:*']), { targets: 'all', actions: 'all' });
});

test('管理ポリシーは中身が読めないので unknown。AdministratorAccess だけ全権限と決まっている', () => {
  const managed = (name) => grantDetail({ target: `preset:${name}`, actions: [], managed: name });
  assert.deepEqual(managed('AdministratorAccess').scope, { targets: 'all', actions: 'all' });
  assert.deepEqual(managed('AmazonS3FullAccess').scope, { targets: 'unknown', actions: 'unknown' });
  assert.deepEqual(managed('AmazonS3ReadOnlyAccess').services, ['s3']);
  assert.equal(managed('AWSLambdaBasicExecutionRole').known, true);
  assert.equal(managed('SomethingCustomByAws').known, false);
});

test('判定の除外を抽出器に持ち込まない', () => {
  const code = readFileSync(new URL('./grants.mjs', import.meta.url), 'utf8');
  assert.ok(!code.includes('NOISE'));
});

test('操作の種類は動詞から決め、読めない動詞は unknown にする', () => {
  const { operations, operationsBasis } = operationsOf(['s3:GetObject', 's3:PutObject', 'lambda:InvokeFunction', 'iam:PassRole', 's3:*', 's3:Frobnicate']);
  assert.deepEqual(Object.values(operations), ['read', 'write', 'invoke', 'permission', 'all', 'unknown']);
  assert.equal(operationsBasis, 'inferred');
  assert.deepEqual(Object.values(operationsOf(['codestar-connections:UseConnection', 'x:UserDefined']).operations), ['invoke', 'unknown']);
});

test('サービスを動かすための管理ポリシーは、用途の分かる権限になる', () => {
  assert.equal(grantDetail({ managed: 'AmazonEKSClusterPolicy' }).access, 'service');
  assert.equal(grantDetail({ managed: 'UnknownPolicy' }).access, undefined);
});
