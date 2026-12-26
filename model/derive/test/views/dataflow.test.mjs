import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveModel } from '../../model.mjs';
import { cfg, fact, factsDocument, makePlan, refs, relation, val } from '../../../../test/support/inputs/model.mjs';
import { buildModel } from '../../../../test/support/inputs/input.mjs';

const RESOURCES = [
  fact('aws_lambda_function.fn', 'aws_lambda_function', { service: 'lambda' }),
  fact('aws_iam_role.role', 'aws_iam_role', { service: 'permission' }),
  fact('aws_sqs_queue.queue', 'aws_sqs_queue', { service: 'sqs' }),
  fact('aws_sns_topic.topic', 'aws_sns_topic', { service: 'sns' }),
  fact('aws_dynamodb_table.table', 'aws_dynamodb_table', { service: 'dynamodb' }),
];
const FN = 'aws_lambda_function.fn';
const ROLE = 'aws_iam_role.role';
const QUEUE = 'aws_sqs_queue.queue';
const TABLE = 'aws_dynamodb_table.table';

function modelOf(relations, resources = []) {
  return deriveModel(factsDocument({ resources: [...RESOURCES, ...resources], relations: [relation('runs-as', FN, ROLE, { as: '実行ロール' }), ...relations] }));
}
const dataEdges = (model) => model.views.data.edges.filter((e) => e.source !== 'internet');
const unresolvedOf = (model, id) => model.nodes.find((n) => n.id === id).unresolvedReferences;

test('相手のリソースベースポリシーが参照元を許可していれば、参照 × リソースベースポリシーの依存にする', () => {
  const model = modelOf([relation('references', FN, QUEUE), relation('resource-policy', FN, QUEUE, { actions: ['sqs:SendMessage'], principals: [] })]);
  const edge = dataEdges(model).find((e) => e.source === FN && e.target === QUEUE);
  assert.ok(edge, '依存の線がある');
  assert.equal(edge.basis, 'resolved');
  assert.deepEqual([...edge.via].sort(), [`references:${FN}->${QUEUE}`, `resource-policy:${FN}->${QUEUE}`].sort());
  assert.equal(unresolvedOf(model, FN), undefined);
});

test('相手のリソースベースポリシーが別の相手だけを許可しているなら、許可なし', () => {
  const model = modelOf([relation('references', FN, QUEUE), relation('resource-policy', 'aws_sns_topic.topic', QUEUE, { actions: ['sqs:SendMessage'], principals: [] })]);
  assert.ok(!dataEdges(model).some((e) => e.source === FN && e.target === QUEUE));
  assert.deepEqual(unresolvedOf(model, FN).map((u) => u.reason), ['none']);
});

test('範囲の分からない AWS 管理ポリシーは、可能性とは言わずポリシー名だけを出す', () => {
  const model = modelOf([relation('references', FN, QUEUE), relation('grant', ROLE, 'preset:SomethingCustomByAws', { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [], known: false })]);
  const [row] = unresolvedOf(model, FN);
  assert.equal(row.reason, 'preset');
  assert.equal(row.detail, 'SomethingCustomByAws');
  assert.ok(!row.text.includes('可能性'));
});

test('ロールの無い参照元と、全リソース許可しかない参照元は、理由を分ける', () => {
  const noRole = fact('aws_lambda_function.bare', 'aws_lambda_function', { service: 'lambda' });
  const model = modelOf(
    [relation('references', 'aws_lambda_function.bare', QUEUE), relation('references', FN, QUEUE), relation('grant', ROLE, 'preset:AmazonSQSFullAccess', { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: ['sqs'], access: 'all', known: true })],
    [noRole],
  );
  assert.deepEqual(unresolvedOf(model, 'aws_lambda_function.bare').map((u) => u.reason), ['no-role']);
  assert.deepEqual(unresolvedOf(model, FN).map((u) => [u.reason, u.detail]), [['broad', 'sqs:*（AmazonSQSFullAccess）']]);
});

test('読み取りも書き込みも、リクエストの進む向き（呼ぶ側 → 相手）の1本にする', () => {
  const edges = dataEdges(modelOf([relation('references', FN, TABLE), relation('grant', ROLE, TABLE, { actions: ['dynamodb:GetItem', 'dynamodb:PutItem'] })]));
  assert.deepEqual(edges.map((e) => [e.source, e.target]), [[FN, TABLE]]);
  assert.deepEqual([...edges[0].actions].sort(), ['dynamodb:GetItem', 'dynamodb:PutItem']);
});

test('メッセージの受け取りは、メッセージの進む向き（キュー → 受け取る側）にする', () => {
  const edges = dataEdges(modelOf([relation('references', FN, QUEUE), relation('grant', ROLE, QUEUE, { actions: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:SendMessage'] })]));
  assert.deepEqual(edges.map((e) => [e.source, e.target]).sort(), [[FN, QUEUE], [QUEUE, FN]]);
  assert.deepEqual([...edges.find((e) => e.source === QUEUE).actions].sort(), ['sqs:DeleteMessage', 'sqs:ReceiveMessage']);
});

test('SG で許可された相手への依存は、双方向にせず使う側 → 相手にする', () => {
  const sgRef = (name) => refs(`aws_security_group.${name}.id`, `aws_security_group.${name}`);
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_vpc.v', 'aws_vpc'),
        cfg('aws_subnet.app', 'aws_subnet', { vpc_id: refs('aws_vpc.v.id', 'aws_vpc.v') }),
        cfg('aws_security_group.fn', 'aws_security_group'),
        cfg('aws_security_group.db', 'aws_security_group'),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', { vpc_config: [{ subnet_ids: refs('aws_subnet.app.id', 'aws_subnet.app'), security_group_ids: sgRef('fn') }], environment: [{ variables: refs('aws_db_instance.db.address', 'aws_db_instance.db') }] }),
        cfg('aws_db_subnet_group.db', 'aws_db_subnet_group', { subnet_ids: refs('aws_subnet.app.id', 'aws_subnet.app') }),
        cfg('aws_db_instance.db', 'aws_db_instance', { db_subnet_group_name: refs('aws_db_subnet_group.db.name', 'aws_db_subnet_group.db'), vpc_security_group_ids: sgRef('db') }),
        cfg('aws_vpc_security_group_ingress_rule.db', 'aws_vpc_security_group_ingress_rule', { security_group_id: sgRef('db'), referenced_security_group_id: sgRef('fn') }),
      ],
    },
    planned: [
      val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
      val('aws_subnet.app', 'aws_subnet', { cidr_block: '10.0.1.0/24' }),
      val('aws_security_group.fn', 'aws_security_group', { id: 'sg-fn', egress: [{ protocol: '-1', from_port: 0, to_port: 0, cidr_blocks: ['0.0.0.0/0'], security_groups: [] }] }),
      val('aws_security_group.db', 'aws_security_group', { id: 'sg-db' }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
      val('aws_db_subnet_group.db', 'aws_db_subnet_group'),
      val('aws_db_instance.db', 'aws_db_instance', { identifier: 'db' }),
      val('aws_vpc_security_group_ingress_rule.db', 'aws_vpc_security_group_ingress_rule', { ip_protocol: 'tcp', from_port: 5432, to_port: 5432, referenced_security_group_id: 'sg-fn' }),
    ],
  });
  const edges = buildModel(plan).views.data.edges.filter((e) => [e.source, e.target].includes('aws_db_instance.db'));
  assert.deepEqual(edges.map((e) => [e.source, e.target, e.bidirectional]), [[FN, 'aws_db_instance.db', false]]);
});
