// 無制限の権限: 抽出器が解決した範囲を、ロールごと・サービスごとにまとめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from './lookup.mjs';
import { broadGrants, wideActionGrants } from './broadAccess.mjs';

const rel = (type, from, to, detail = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'resolved', detail, evidence: [{ address: from }] });
const facts = (relations) => ({ resources: [], relations });
const action = (a) => ({ service: a === '*' ? '*' : a.split(':')[0], action: a });
const allow = (role, target, actions) => rel('allow', role, target, { actions, unrestricted: actions.map(action) });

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
  assert.deepEqual(grants[0].via, ['allow:role->any:*']);
});

test('Action も Resource も * なら、すべてのサービスへの許可にする', () => {
  const grants = broadGrants(lookup(facts([allow('role', 'any:*', ['*'])])));
  assert.deepEqual(grants.map((g) => [g.service, g.label]), [['*', '*:*']]);
});

test('範囲が分かっている管理ポリシーだけを全リソースへの許可にする', () => {
  const f = lookup(
    facts([
      rel('managed-policy', 'admin', 'managed:AdministratorAccess', { scope: { service: '*', access: 'all' } }),
      rel('managed-policy', 'reader', 'managed:AmazonS3ReadOnlyAccess', { scope: { service: 's3', access: 'read' } }),
      rel('managed-policy', 'fn', 'managed:SomethingCustomByAws', { scope: null }),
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

test('個別のリソースへの無制限の操作は、全リソースへの許可と分けて読む', () => {
  const f = lookup(facts([allow('role', 'bucket', ['s3:*']), rel('allow', 'role', 'queue', { actions: ['sqs:SendMessage'], unrestricted: [] })]));
  assert.deepEqual(broadGrants(f), []);
  assert.deepEqual(wideActionGrants(f).map((g) => [g.role, g.label]), [['role', 's3:*']]);
});
