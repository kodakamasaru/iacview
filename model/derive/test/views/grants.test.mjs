import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveModel } from '../../model.mjs';
import { fact, factsDocument, relation } from '../../../../test/support/inputs/model.mjs';

const allow = (role, target, actions) => relation('grant', role, target, { scope: { targets: target === 'any:*' ? 'all' : 'listed', actions: 'listed' }, actions, services: [] });
const preset = (role, name, services, access) => relation('grant', role, `preset:${name}`, { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services, access, known: services.length > 0 });

function broadEdges(relations) {
  const roles = [...new Set(relations.map((r) => r.from))].map((id) => fact(id, 'aws_iam_role'));
  const model = deriveModel(factsDocument({ resources: roles, relations: relations.map((r, i) => ({ ...r, id: `${r.id}#${i}` })) }));
  return model.views.permission.edges.filter((e) => e.kind === 'allow-broad');
}

test('全リソースへの許可を、ロールごと・サービスごとにまとめる', () => {
  const edges = broadEdges([allow('aws_iam_role.role', 'any:*', ['s3:GetObject', 's3:PutObject']), allow('aws_iam_role.role', 'any:*', ['sqs:SendMessage'])]);
  assert.deepEqual(
    edges.map((e) => [e.source, e.label]),
    [
      ['aws_iam_role.role', 's3:GetObject/PutObject'],
      ['aws_iam_role.role', 'sqs:SendMessage'],
    ],
  );
  assert.notEqual(edges[0].target, edges[1].target);
  assert.deepEqual(edges[0].via, ['grant:aws_iam_role.role->any:*#0']);
});

test('Action も Resource も * なら、すべてのサービスへの許可にする', () => {
  assert.deepEqual(broadEdges([allow('aws_iam_role.role', 'any:*', ['*'])]).map((e) => e.label), ['*:*']);
});

test('範囲が分かっている管理ポリシーだけを全リソースへの許可にする', () => {
  const edges = broadEdges([
    preset('aws_iam_role.admin', 'AdministratorAccess', ['*'], 'all'),
    preset('aws_iam_role.reader', 'AmazonS3ReadOnlyAccess', ['s3'], 'read'),
    preset('aws_iam_role.fn', 'SomethingCustomByAws', []),
  ]);
  assert.deepEqual(
    edges.map((e) => [e.source, e.label]),
    [
      ['aws_iam_role.admin', '*:*（AdministratorAccess）'],
      ['aws_iam_role.reader', 's3:読み取り（AmazonS3ReadOnlyAccess）'],
    ],
  );
});

test('基本の実行権限だけの全リソース許可は線にしない', () => {
  assert.deepEqual(broadEdges([allow('aws_iam_role.role', 'any:*', ['logs:PutLogEvents', 'ec2:CreateNetworkInterface'])]), []);
});

test('対象の読めない許可は、全リソースへの線にしない', () => {
  const unread = relation('grant', 'aws_iam_role.role', 'any:*', { scope: { targets: 'unknown', actions: 'listed' }, actions: ['s3:GetObject'], services: ['s3'] });
  assert.deepEqual(broadEdges([unread]), []);
});
