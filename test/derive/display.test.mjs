import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../model/extract/facts.mjs';
import { deriveModel } from '../../model/derive/model.mjs';
import { fact, factsDocument, planOfResources, relation } from '../support/model.mjs';

const nodeOf = (model, id) => model.nodes.find((n) => n.id === id);
const modelOfResources = (resources) => deriveModel(extractFacts(planOfResources(resources), {}));

test('段は種類の表で決め、表で決まっていない種類はカテゴリで決める', () => {
  const model = modelOfResources([
    { type: 'aws_wafv2_web_acl', name: 'w' },
    { type: 'aws_kinesis_stream', name: 'k' },
    { type: 'aws_codepipeline', name: 'p' },
    { type: 'aws_lb', name: 'a', values: { load_balancer_type: 'application' } },
    { type: 'aws_dynamodb_table', name: 't' },
  ]);
  const stage = (id) => nodeOf(model, id).stage;
  assert.equal(stage('aws_wafv2_web_acl.w'), 'entry');
  assert.equal(stage('aws_kinesis_stream.k'), 'trigger');
  assert.equal(stage('aws_codepipeline.p'), 'support');
  assert.equal(stage('aws_lb.a'), 'entry');
  assert.equal(stage('aws_dynamodb_table.t'), 'storage');
});

test('variant ごとに表示が変わり、表に無い variant は種類の頭に戻る', () => {
  const model = deriveModel(factsDocument({ resources: [fact('aws_lb.n', 'aws_lb', { variant: 'network' }), fact('aws_lb.u', 'aws_lb', { variant: 'unknown' })] }));
  const network = nodeOf(model, 'aws_lb.n');
  assert.deepEqual([network.type, network.kind, network.category], ['aws_lb.network', 'NLB', 'network']);
  assert.equal(nodeOf(model, 'aws_lb.u').kind, 'ALB');
});

test('表に無い種類でも落ちず、図に出せる', () => {
  const model = deriveModel(factsDocument({ resources: [fact('acme_instance.x', 'acme_instance')] }));
  const node = nodeOf(model, 'acme_instance.x');
  assert.deepEqual([node.type, node.kind, node.category, node.section, node.stage, node.icon, node.plumbing], ['acme_instance', 'acme_instance', 'external', 'other', 'support', null, false]);
});

test('配管を決める', () => {
  const model = modelOfResources([{ type: 'aws_nat_gateway', name: 'n' }, { type: 'aws_s3_bucket', name: 'b' }]);
  assert.equal(nodeOf(model, 'aws_nat_gateway.n').plumbing, true);
  assert.equal(nodeOf(model, 'aws_s3_bucket.b').plumbing, false);
});

test('主体のアイコンは、関係を書いたリソースのクラウドで決める', () => {
  const holders = { 'aws_s3_bucket_policy.p': 's3.amazonaws.com', 'google_storage_bucket_iam_member.m': 'user:alice@example.com', 'random_id.r': 'user:bob@example.com' };
  const relations = Object.entries(holders).map(([address, principal]) => relation('resource-policy', `principal:${principal}`, 'aws_s3_bucket.b', { actions: ['s3:GetObject'], principals: [principal] }, [{ address }]));
  const configs = Object.fromEntries(Object.keys(holders).map((address) => [address, { type: address.split('.')[0], name: address.split('.')[1], config: [], refs: [] }]));
  const model = deriveModel(factsDocument({ resources: [fact('aws_s3_bucket.b', 'aws_s3_bucket', { service: 's3' })], relations, configs }));
  const icon = (principal) => nodeOf(model, `principal:${principal}`).icon;
  assert.equal(icon('s3.amazonaws.com'), 'aws-s3');
  assert.equal(icon('user:alice@example.com'), 'gcp-iam');
  assert.equal(icon('user:bob@example.com'), null);
});
