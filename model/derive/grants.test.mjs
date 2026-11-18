// 無制限の権限: 抽出器が解決した範囲を、ロールごと・サービスごとにまとめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from '../facts/lookup.mjs';
import { broadGrants } from './grants.mjs';

const rel = (type, from, to, detail = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'resolved', detail, evidence: [{ address: from }] });
// 権限の持ち主は AWS のロール（操作の読み方は持ち主のクラウドで決まる）
const facts = (relations) => ({ resources: [...new Set(relations.map((r) => r.from))].map((id) => ({ id, type: 'aws_iam_role' })), relations });
const allow = (role, target, actions) => rel('grant', role, target, { scope: { targets: target === 'any:*' ? 'all' : 'listed', actions: 'listed' }, actions, services: [] });
const preset = (role, name, services, access) => rel('grant', role, `preset:${name}`, { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services, access, known: services.length > 0 });

test('全リソースへの許可を、ロールごと・サービスごとにまとめる', () => {
  const f = lookup(facts([allow('role', 'any:*', ['s3:GetObject', 's3:PutObject']), allow('role', 'any:*', ['sqs:SendMessage'])]));
  const grants = broadGrants(f);
  assert.deepEqual(
    grants.map((g) => [g.role, g.service, g.label]),
    [
      ['role', 's3', 's3:GetObject/PutObject'],
      ['role', 'sqs', 'sqs:SendMessage'],
    ],
  );
  assert.deepEqual(grants[0].via, ['grant:role->any:*']);
});

test('Action も Resource も * なら、すべてのサービスへの許可にする', () => {
  const grants = broadGrants(lookup(facts([allow('role', 'any:*', ['*'])])));
  assert.deepEqual(grants.map((g) => [g.service, g.label]), [['*', '*:*']]);
});

test('範囲が分かっている管理ポリシーだけを全リソースへの許可にする', () => {
  const f = lookup(
    facts([
      preset('admin', 'AdministratorAccess', ['*'], 'all'),
      preset('reader', 'AmazonS3ReadOnlyAccess', ['s3'], 'read'),
      preset('fn', 'SomethingCustomByAws', []),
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

test('基本の実行権限だけの全リソース許可は線にしない', () => {
  assert.deepEqual(broadGrants(lookup(facts([allow('role', 'any:*', ['logs:PutLogEvents', 'ec2:CreateNetworkInterface'])]))), []);
});

test('対象の読めない許可は、全リソースへの線にしない', () => {
  const unread = rel('grant', 'role', 'any:*', { scope: { targets: 'unknown', actions: 'listed' }, actions: ['s3:GetObject'], services: ['s3'] });
  assert.deepEqual(broadGrants(lookup(facts([unread]))), []);
});
