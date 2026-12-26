import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { factsOfPath } from '../../../../test/support/inputs/input.mjs';
import { factsWithSource, refsIn } from '../../../../test/support/inputs/terraform.mjs';

const resource = (address, expressions = {}, values = {}) => {
  const [type, name] = address.split('.');
  return { cfg: { address, type, name, mode: 'managed', expressions }, val: { address, type, name, mode: 'managed', values } };
};

function factsOf(...resources) {
  return factsWithSource({
    configuration: { root_module: { resources: resources.map((r) => r.cfg) } },
    planned_values: { root_module: { resources: resources.map((r) => r.val) } },
  });
}

const queue = resource('aws_sqs_queue.q', {}, { name: 'orders', arn: 'arn:aws:sqs:ap-northeast-1:123456789012:orders' });
const fn = resource('aws_lambda_function.f', {}, { function_name: 'orders', arn: 'arn:aws:lambda:ap-northeast-1:123456789012:function:orders' });
const constant = (value) => ({ constant_value: value });

test('ARN の文字列は、どの属性でも相手に解決する', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:orders';
  const facts = factsOf(queue, resource('aws_lambda_event_source_mapping.m', { event_source_arn: constant(arn) }, { event_source_arn: arn }));
  assert.deepEqual(refsIn(facts, 'aws_lambda_event_source_mapping.m'), ['aws_sqs_queue.q']);
});

test('名前の文字列は、相手の名前を書く属性だけで解決する', () => {
  const facts = factsOf(
    fn,
    resource('aws_lambda_permission.p', { function_name: constant('orders') }, { function_name: 'orders' }),
    resource('aws_sns_topic.t', { display_name: constant('orders') }, { display_name: 'orders' }),
  );
  assert.deepEqual(refsIn(facts, 'aws_lambda_permission.p'), ['aws_lambda_function.f']);
  assert.deepEqual(refsIn(facts, 'aws_sns_topic.t'), []);
});

test('ワイルドカードの ARN は複数を指すので解決しない', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:*';
  const facts = factsOf(queue, resource('aws_lambda_event_source_mapping.m', { event_source_arn: constant(arn) }, { event_source_arn: arn }));
  assert.deepEqual(refsIn(facts, 'aws_lambda_event_source_mapping.m'), []);
});

test('自分の属性に書かれた自分の ARN は、自分への参照にしない', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:orders';
  const self = resource('aws_sqs_queue.q', { arn: constant(arn) }, { name: 'orders', arn });
  const facts = factsOf(self);
  assert.deepEqual(refsIn(facts, 'aws_sqs_queue.q'), []);
});

test('参照で解決できている式は変えない', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:orders';
  const other = resource('aws_sqs_queue.other', {}, { name: 'other' });
  const facts = factsOf(queue, other, resource('aws_lambda_event_source_mapping.m', { event_source_arn: { references: ['aws_sqs_queue.other.arn', 'aws_sqs_queue.other'] } }, { event_source_arn: arn }));
  assert.deepEqual(refsIn(facts, 'aws_lambda_event_source_mapping.m'), ['aws_sqs_queue.other']);
});

test('ネストしたブロックの中の文字列も解決する', () => {
  const domain = 'assets.s3.ap-northeast-1.amazonaws.com';
  const bucket = resource('aws_s3_bucket.b', {}, { bucket: 'assets' });
  const facts = factsOf(bucket, resource('aws_cloudfront_distribution.c', { origin: [{ domain_name: constant(domain) }] }, { origin: [{ domain_name: domain }] }));
  assert.deepEqual(refsIn(facts, 'aws_cloudfront_distribution.c'), ['aws_s3_bucket.b']);
});

test('同じ接続を参照で書いても文字列で書いても、同じ関係になる（実際の plan）', () => {
  const relationsOf = (name) => {
    const dir = fileURLToPath(new URL(`../../../../test/fixtures/wiring/${name}`, import.meta.url));
    const facts = factsOfPath(`${dir}/plan.json`, dir);
    return facts.relations.filter((r) => ['flow', 'references', 'resource-policy', 'grant', 'runs-as'].includes(r.type)).map((r) => `${r.type} ${r.from} -> ${r.to}`).sort();
  };
  const written = relationsOf('ref');
  assert.equal(written.length, 12);
  assert.deepEqual(relationsOf('literal'), written);
});

test('適用済みの ID の文字列は、ノードでない置き場所の種類でも、どの属性でも解決する', () => {
  const subnet = resource('aws_subnet.a', {}, { id: 'subnet-0123456789abcdef0' });
  const facts = factsOf(subnet, resource('aws_instance.i', { subnet_id: constant('subnet-0123456789abcdef0') }, { subnet_id: 'subnet-0123456789abcdef0' }));
  assert.deepEqual(refsIn(facts, 'aws_instance.i'), ['aws_subnet.a']);
});

test('リストの値は、要素ごとに解決する', () => {
  const groups = ['sg-0123456789abcdef0', 'sg-0123456789abcdef1'];
  const [a, b] = groups.map((id, i) => resource(`aws_security_group.g${i}`, {}, { id }));
  const facts = factsOf(a, b, resource('aws_instance.i', { vpc_security_group_ids: { references: ['var.groups'] } }, { vpc_security_group_ids: groups }));
  assert.deepEqual(refsIn(facts, 'aws_instance.i').sort(), ['aws_security_group.g0', 'aws_security_group.g1']);
});

test('ID の形をした名前は、ID で見つからなければ名前で解決する', () => {
  const bucket = resource('aws_s3_bucket.b', {}, { bucket: 'data-0123456789' });
  const facts = factsOf(bucket, resource('aws_s3_bucket_policy.p', { bucket: constant('data-0123456789') }, { bucket: 'data-0123456789' }));
  assert.deepEqual(refsIn(facts, 'aws_s3_bucket_policy.p'), ['aws_s3_bucket.b']);
});

test('ARN が値として一致すれば、名前の読み方を持たない種類でも解決する', () => {
  const arn = 'arn:aws:elasticloadbalancing:ap-northeast-1:123456789012:loadbalancer/app/web/0123456789abcdef';
  const facts = factsOf(resource('aws_lb.l', {}, { arn }), resource('aws_lb_listener.h', { load_balancer_arn: constant(arn) }, { load_balancer_arn: arn }));
  assert.deepEqual(refsIn(facts, 'aws_lb_listener.h'), ['aws_lb.l']);
});
