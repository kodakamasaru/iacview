// 全リソース許可: 全リソース許可（Resource: * と、全リソースが対象の AWS 管理ポリシー）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from './lookup.mjs';
import { broadGrants } from './broadAccess.mjs';

const rel = (type, from, to, detail = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'resolved', detail, evidence: [{ address: from }] });

function facts(relations) {
  return { resources: [], relations };
}

test('Resource: * の許可を、ロールごと・サービスごとにまとめる（ログ出力などの基本の実行権限は外す）', () => {
  const f = lookup(
    facts([
      rel('allow', 'role', 'any:*', { actions: ['s3:GetObject', 's3:PutObject', 'logs:PutLogEvents'] }),
      rel('allow', 'role', 'any:*', { actions: ['sqs:SendMessage'] }),
      rel('allow', 'other', 'any:*', { actions: ['logs:CreateLogStream', 'ec2:CreateNetworkInterface'] }),
    ]),
  );
  const grants = broadGrants(f);
  assert.deepEqual(
    grants.map((g) => [g.role, g.service, g.label]),
    [
      ['role', 's3', 's3:GetObject/PutObject'],
      ['role', 'sqs', 'sqs:SendMessage'],
    ],
  );
  assert.deepEqual(grants[0].via, ['allow:role->any:*']);
});

test('Action も Resource も * なら、すべてのサービスへの許可にする', () => {
  const grants = broadGrants(lookup(facts([rel('allow', 'role', 'any:*', { actions: ['*'] })])));
  assert.deepEqual(grants.map((g) => [g.service, g.label]), [['*', '*:*']]);
});

test('全リソースが対象の AWS 管理ポリシーは全リソース許可にする。サービス用の基本のポリシーと、知らないポリシーは全リソース許可にしない', () => {
  const f = lookup(
    facts([
      rel('managed-policy', 'admin', 'managed:AdministratorAccess'),
      rel('managed-policy', 'reader', 'managed:AmazonS3ReadOnlyAccess'),
      rel('managed-policy', 'fn', 'managed:AWSLambdaBasicExecutionRole'),
      rel('managed-policy', 'fn', 'managed:SomethingCustomByAws'),
    ]),
  );
  assert.deepEqual(
    broadGrants(f).map((g) => [g.role, g.service, g.label]),
    [
      ['admin', '*', '*:*（AdministratorAccess）'],
      ['reader', 's3', 's3:読み取り（AmazonS3ReadOnlyAccess）'],
    ],
  );
});

test('基本の実行権限だけの管理ポリシーは「何を許可しているか分かっている」ものとして扱う', async () => {
  const { isKnownManagedPolicy } = await import('./broadAccess.mjs');
  assert.equal(isKnownManagedPolicy('AmazonECSTaskExecutionRolePolicy'), true);
  assert.equal(isKnownManagedPolicy('AmazonS3ReadOnlyAccess'), true);
  assert.equal(isKnownManagedPolicy('SomethingCustomByAws'), false);
});
