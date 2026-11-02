// 依存: 参照と許可（IAM・リソースベースポリシー）を組み合わせた線と、線にならなかった参照の理由
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from '../facts/lookup.mjs';
import { buildDataView } from './dataflow.mjs';
import { unresolvedReferences } from './unresolved.mjs';

const rel = (type, from, to, detail = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'resolved', detail, evidence: [{ address: from }] });
const res = (id, type, service) => ({ id, type, managed: true, node: true, values: {}, service });

function facts(relations) {
  return {
    resources: [res('fn', 'aws_lambda_function', 'lambda'), res('role', 'aws_iam_role', 'permission'), res('queue', 'aws_sqs_queue', 'sqs'), res('topic', 'aws_sns_topic', 'sns'), res('table', 'aws_dynamodb_table', 'dynamodb')],
    relations: [rel('runs-as', 'fn', 'role', { as: '実行ロール' }), ...relations],
  };
}
const nodeIds = new Set(['fn', 'role', 'queue', 'topic', 'table']);

test('相手のリソースベースポリシーが参照元を許可していれば、参照 × リソースベースポリシーの依存にする', () => {
  const f = lookup(facts([rel('references', 'fn', 'queue'), rel('resource-policy', 'fn', 'queue', { actions: ['sqs:SendMessage'], principals: [] })]));
  const edge = buildDataView(f, nodeIds, []).edges.find((e) => e.source === 'fn' && e.target === 'queue');
  assert.ok(edge, '依存の線がある');
  assert.equal(edge.basis, 'resolved');
  assert.deepEqual([...edge.via].sort(), ['references:fn->queue', 'resource-policy:fn->queue'].sort());
  assert.equal(unresolvedReferences(f, nodeIds, buildDataView(f, nodeIds, []).edges).get('fn'), undefined);
});

test('相手のリソースベースポリシーが別の相手だけを許可しているなら、許可なし', () => {
  const f = lookup(facts([rel('references', 'fn', 'queue'), rel('resource-policy', 'topic', 'queue', { actions: ['sqs:SendMessage'], principals: [] })]));
  const edges = buildDataView(f, nodeIds, []).edges;
  assert.ok(!edges.some((e) => e.source === 'fn' && e.target === 'queue'));
  assert.deepEqual(unresolvedReferences(f, nodeIds, edges).get('fn').map((u) => u.reason), ['none']);
});

test('範囲の分からない AWS 管理ポリシーは、可能性とは言わずポリシー名だけを出す', () => {
  const f = lookup(facts([rel('references', 'fn', 'queue'), rel('grant', 'role', 'preset:SomethingCustomByAws', { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [], known: false })]));
  const [row] = unresolvedReferences(f, nodeIds, buildDataView(f, nodeIds, []).edges).get('fn');
  assert.equal(row.reason, 'preset');
  assert.equal(row.detail, 'SomethingCustomByAws');
  assert.ok(!row.text.includes('可能性'));
});

test('読み取りも書き込みも、リクエストの進む向き（呼ぶ側 → 相手）の1本にする', () => {
  const f = lookup(facts([rel('references', 'fn', 'table'), rel('grant', 'role', 'table', { actions: ['dynamodb:GetItem', 'dynamodb:PutItem'] })]));
  const edges = buildDataView(f, nodeIds, []).edges;
  assert.deepEqual(edges.map((e) => [e.source, e.target]), [['fn', 'table']]);
  assert.deepEqual([...edges[0].actions].sort(), ['dynamodb:GetItem', 'dynamodb:PutItem']);
});

test('メッセージの受け取りは、メッセージの進む向き（キュー → 受け取る側）にする', () => {
  const f = lookup(facts([rel('references', 'fn', 'queue'), rel('grant', 'role', 'queue', { actions: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:SendMessage'] })]));
  const edges = buildDataView(f, nodeIds, []).edges;
  assert.deepEqual(edges.map((e) => [e.source, e.target]).sort(), [['fn', 'queue'], ['queue', 'fn']]);
  assert.deepEqual([...edges.find((e) => e.source === 'queue').actions].sort(), ['sqs:DeleteMessage', 'sqs:ReceiveMessage']);
});

test('SG で許可された相手への依存は、双方向にせず使う側 → 相手にする', () => {
  const f = lookup(facts([rel('references', 'fn', 'queue')]));
  const sg = { kind: 'firewall', source: 'fn', target: 'queue', label: 'TCP 5432', basis: 'resolved', via: ['sg:x'], evidence: [] };
  const [edge] = buildDataView(f, nodeIds, [sg]).edges;
  assert.deepEqual([edge.source, edge.target, edge.bidirectional], ['fn', 'queue', false]);
});
