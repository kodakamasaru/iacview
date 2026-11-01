// 種類の表: 段・アイコン・配管は表示器が決める
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resourceDisplay, stageOf, withDisplay } from './display.mjs';
import { CATALOG } from '../extract/aws/catalog.mjs';

test('stageOf は種類の表で段を決め、表に無い種類はカテゴリで決める', () => {
  assert.equal(stageOf('aws_wafv2_web_acl', 'security'), 'entry');
  assert.equal(stageOf('aws_kinesis_stream', 'messaging'), 'trigger');
  assert.equal(stageOf('aws_codepipeline', 'compute'), 'support');
  assert.equal(stageOf('aws_lb.application', 'network'), 'entry');
  assert.equal(stageOf('aws_something_new', 'database'), 'storage');
  assert.equal(stageOf('aws_unknown', undefined), 'support');
});

test('抽出器がノードにする種類は、すべて表示の行を持つ', () => {
  Object.keys(CATALOG).forEach((type) => assert.notEqual(resourceDisplay({ type }).kind, type, type));
});

test('variant ごとに表示が変わり、表に無い variant は種類の頭に戻る', () => {
  assert.deepEqual(resourceDisplay({ type: 'aws_lb', variant: 'network' }), { type: 'aws_lb.network', kind: 'NLB', category: 'network' });
  assert.equal(resourceDisplay({ type: 'aws_lb', variant: 'unknown' }).kind, 'ALB');
});

test('表に無い種類でも落ちず、図に出せる', () => {
  assert.deepEqual(resourceDisplay({ type: 'acme_instance' }), { type: 'acme_instance', kind: 'acme_instance', category: 'external' });
  assert.deepEqual(withDisplay({ type: 'acme_instance', category: 'external' }), { type: 'acme_instance', category: 'external', section: 'other', stage: 'support', icon: null, plumbing: false });
});

test('配管とプリンシパルのアイコンを決める', () => {
  assert.equal(withDisplay({ type: 'aws_nat_gateway', category: 'network' }).plumbing, true);
  assert.equal(withDisplay({ type: 'principal', name: 's3.amazonaws.com', category: 'external' }).icon, 'aws-s3');
  assert.equal(withDisplay({ type: 'principal', name: 'user:alice@example.com', category: 'external' }).icon, 'gcp-iam');
});
