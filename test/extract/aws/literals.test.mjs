import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { indexPlan, refsOf } from '../../../model/extract/plan.mjs';
import { withAwsLiteralRefs } from '../../../model/extract/aws/literals.mjs';
import { scanStack } from '../../../model/extract/terraform/source.mjs';

const resource = (address, expressions = {}, values = {}) => {
  const [type, name] = address.split('.');
  return { cfg: { address, type, name, mode: 'managed', expressions }, val: { address, type, name, mode: 'managed', values } };
};

function indexOf(...resources) {
  return withAwsLiteralRefs(
    indexPlan({
      configuration: { root_module: { resources: resources.map((r) => r.cfg) } },
      planned_values: { root_module: { resources: resources.map((r) => r.val) } },
    }),
  );
}

const queue = resource('aws_sqs_queue.q', {}, { name: 'orders', arn: 'arn:aws:sqs:ap-northeast-1:123456789012:orders' });
const fn = resource('aws_lambda_function.f', {}, { function_name: 'orders', arn: 'arn:aws:lambda:ap-northeast-1:123456789012:function:orders' });
const constant = (value) => ({ constant_value: value });

test('ARN の文字列は、どの属性でも相手に解決する', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:orders';
  const index = indexOf(queue, resource('aws_lambda_event_source_mapping.m', { event_source_arn: constant(arn) }, { event_source_arn: arn }));
  assert.deepEqual(refsOf(index.get('aws_lambda_event_source_mapping.m').expressions.event_source_arn, index), ['aws_sqs_queue.q']);
});

test('名前の文字列は、相手の名前を書く属性だけで解決する', () => {
  const index = indexOf(
    fn,
    resource('aws_lambda_permission.p', { function_name: constant('orders') }, { function_name: 'orders' }),
    resource('aws_sns_topic.t', { display_name: constant('orders') }, { display_name: 'orders' }),
  );
  assert.deepEqual(refsOf(index.get('aws_lambda_permission.p').expressions.function_name, index), ['aws_lambda_function.f']);
  assert.deepEqual(refsOf(index.get('aws_sns_topic.t').expressions.display_name, index), []);
});

test('ワイルドカードの ARN は複数を指すので解決しない', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:*';
  const index = indexOf(queue, resource('aws_lambda_event_source_mapping.m', { event_source_arn: constant(arn) }, { event_source_arn: arn }));
  assert.deepEqual(refsOf(index.get('aws_lambda_event_source_mapping.m').expressions.event_source_arn, index), []);
});

test('自分の属性に書かれた自分の ARN は、自分への参照にしない', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:orders';
  const self = resource('aws_sqs_queue.q', { arn: constant(arn) }, { name: 'orders', arn });
  const index = indexOf(self);
  assert.deepEqual(refsOf(index.get('aws_sqs_queue.q').expressions.arn, index), []);
});

test('参照で解決できている式は変えない', () => {
  const arn = 'arn:aws:sqs:ap-northeast-1:123456789012:orders';
  const other = resource('aws_sqs_queue.other', {}, { name: 'other' });
  const index = indexOf(queue, other, resource('aws_lambda_event_source_mapping.m', { event_source_arn: { references: ['aws_sqs_queue.other.arn', 'aws_sqs_queue.other'] } }, { event_source_arn: arn }));
  assert.deepEqual(refsOf(index.get('aws_lambda_event_source_mapping.m').expressions.event_source_arn, index), ['aws_sqs_queue.other']);
});

test('ネストしたブロックの中の文字列も解決する', () => {
  const domain = 'assets.s3.ap-northeast-1.amazonaws.com';
  const bucket = resource('aws_s3_bucket.b', {}, { bucket: 'assets' });
  const index = indexOf(bucket, resource('aws_cloudfront_distribution.c', { origin: [{ domain_name: constant(domain) }] }, { origin: [{ domain_name: domain }] }));
  assert.deepEqual(refsOf(index.get('aws_cloudfront_distribution.c').expressions.origin[0].domain_name, index), ['aws_s3_bucket.b']);
});

test('同じ接続を参照で書いても文字列で書いても、同じ関係になる（実際の plan）', () => {
  const relationsOf = (name) => {
    const dir = fileURLToPath(new URL(`../../fixtures/wiring/${name}`, import.meta.url));
    const { sources, ...scanned } = scanStack(dir);
    const facts = extractFacts(JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8')), sources, scanned);
    return facts.relations.filter((r) => ['flow', 'references', 'resource-policy', 'grant', 'runs-as'].includes(r.type)).map((r) => `${r.type} ${r.from} -> ${r.to}`).sort();
  };
  const written = relationsOf('ref');
  assert.equal(written.length, 12);
  assert.deepEqual(relationsOf('literal'), written);
});

test('適用済みの ID の文字列は、ノードでない置き場所の種類でも、どの属性でも解決する', () => {
  const subnet = resource('aws_subnet.a', {}, { id: 'subnet-0123456789abcdef0' });
  const index = indexOf(subnet, resource('aws_instance.i', { subnet_id: constant('subnet-0123456789abcdef0') }, { subnet_id: 'subnet-0123456789abcdef0' }));
  assert.deepEqual(refsOf(index.get('aws_instance.i').expressions.subnet_id, index), ['aws_subnet.a']);
});

test('リストの値は、要素ごとに解決する', () => {
  const groups = ['sg-0123456789abcdef0', 'sg-0123456789abcdef1'];
  const [a, b] = groups.map((id, i) => resource(`aws_security_group.g${i}`, {}, { id }));
  const index = indexOf(a, b, resource('aws_instance.i', { vpc_security_group_ids: { references: ['var.groups'] } }, { vpc_security_group_ids: groups }));
  assert.deepEqual(refsOf(index.get('aws_instance.i').expressions.vpc_security_group_ids, index).sort(), ['aws_security_group.g0', 'aws_security_group.g1']);
});

test('ID の形をした名前は、ID で見つからなければ名前で解決する', () => {
  const bucket = resource('aws_s3_bucket.b', {}, { bucket: 'data-0123456789' });
  const index = indexOf(bucket, resource('aws_s3_bucket_policy.p', { bucket: constant('data-0123456789') }, { bucket: 'data-0123456789' }));
  assert.deepEqual(refsOf(index.get('aws_s3_bucket_policy.p').expressions.bucket, index), ['aws_s3_bucket.b']);
});

test('ARN が値として一致すれば、名前の読み方を持たない種類でも解決する', () => {
  const arn = 'arn:aws:elasticloadbalancing:ap-northeast-1:123456789012:loadbalancer/app/web/0123456789abcdef';
  const index = indexOf(resource('aws_lb.l', {}, { arn }), resource('aws_lb_listener.h', { load_balancer_arn: constant(arn) }, { load_balancer_arn: arn }));
  assert.deepEqual(refsOf(index.get('aws_lb_listener.h').expressions.load_balancer_arn, index), ['aws_lb.l']);
});
