// 文字列の参照: 名前や ARN で書かれた相手を、参照と同じ結果にする
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { indexPlan, refsOf } from '../plan.mjs';
import { withAwsLiteralRefs } from './literals.mjs';
import { scanStack } from '../terraform/source.mjs';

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
