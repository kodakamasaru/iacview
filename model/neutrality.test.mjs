// 技術に依存しないことの確認。mode./fixtures/gcp/facts.json は、実際の GCP の terraform plan を正本の語彙に変換したもの。
// 評価器と表示器の共通部分は、クラウドが変わっても修正なしで動く
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from './extract/facts.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { deriveModel } from './derive/model.mjs';

const facts = JSON.parse(readFileSync(new URL('./fixtures/gcp/facts.json', import.meta.url), 'utf8'));

test('GCP の正本でも、同じ考え方の問題を指摘する', () => {
  assert.deepEqual(
    evaluate(facts).map((x) => `${x.rule} ${x.target} ${x.message}`).sort(),
    [
      'broad-permission google_cloud_run_v2_service.api 無制限の権限（roles/editor）',
      'broad-permission google_compute_instance.public 無制限の権限（roles/editor）',
      'internet-reachable google_cloud_run_v2_service.api インターネットから到達（公開エンドポイント）',
      'internet-reachable google_compute_instance.public インターネットから到達（tcp/22）',
      'internet-reachable google_sql_database_instance.db インターネットから到達（公開ポリシー）',
      'internet-reachable google_storage_bucket.b インターネットから到達（公開ポリシー）',
    ],
  );
});

test('GCP の正本でも図ができる。種類の表が無いものは、種類の名前で出す', () => {
  const model = deriveModel(facts, evaluate(facts));
  const node = (id) => model.nodes.find((n) => n.id === id);
  assert.equal(node('google_compute_instance.public').kind, 'google_compute_instance');
  assert.equal(node('google_compute_instance.public').icon, null);
  assert.equal(model.views.unified.parents['tier:google_compute_network.main:app'], 'google_compute_network.main');
  assert.ok(model.views.network.edges.some((e) => e.source === 'internet' && e.target === 'google_compute_instance.public' && e.label === 'tcp/22'));
});

test('経路の事実が無いクラウドでは、public / private を言わない', () => {
  const subnet = deriveModel(facts).nodes.find((n) => n.id === 'tier:google_compute_network.main:app');
  assert.equal(subnet.kind, 'Subnet');
});

test('「サービス:操作」の形でない権限の名前は、そのまま線のラベルにする', () => {
  const labels = deriveModel(facts).views.permission.edges.map((e) => e.label);
  assert.ok(labels.includes('roles/storage.objectAdmin'), labels.join(' | '));
});

test('読めないプロバイダのリソースは件数を残し、空の図に理由を出す', () => {
  const resource = { address: 'google_compute_network.main', type: 'google_compute_network', name: 'main', mode: 'managed' };
  const extracted = extractFacts({
    configuration: { root_module: { resources: [{ ...resource, expressions: {} }] } },
    planned_values: { root_module: { resources: [{ ...resource, values: {} }] } },
  });
  assert.deepEqual(extracted.meta.unsupported, { google_compute_network: 1 });
  const { unified } = deriveModel(extracted).views;
  assert.equal(unified.empty, '未対応のリソース（google_compute_network 1 件）');
  assert.deepEqual(unified.nodes, []);
});

test('AWS でも抽出器が読まない種類は、未対応として種類ごとに数える', () => {
  const resources = [
    { address: 'aws_mq_broker.a', type: 'aws_mq_broker', name: 'a', mode: 'managed' },
    { address: 'aws_mq_broker.b', type: 'aws_mq_broker', name: 'b', mode: 'managed' },
    { address: 'aws_s3_bucket_versioning.v', type: 'aws_s3_bucket_versioning', name: 'v', mode: 'managed' },
    { address: 'data.aws_mq_broker.d', type: 'aws_mq_broker', name: 'd', mode: 'data' },
  ];
  const extracted = extractFacts({
    configuration: { root_module: { resources: resources.map((r) => ({ ...r, expressions: {} })) } },
    planned_values: { root_module: { resources: resources.map((r) => ({ ...r, values: {} })) } },
  });
  assert.deepEqual(extracted.meta.unsupported, { aws_mq_broker: 2 });
});

test('AWS のリソースだけなら、未対応は無い', () => {
  const resource = { address: 'aws_s3_bucket.b', type: 'aws_s3_bucket', name: 'b', mode: 'managed' };
  const extracted = extractFacts({
    configuration: { root_module: { resources: [{ ...resource, expressions: {} }] } },
    planned_values: { root_module: { resources: [{ ...resource, values: { bucket: 'b' } }] } },
  });
  assert.deepEqual(extracted.meta.unsupported, {});
  assert.equal(deriveModel(extracted).views.unified.empty, undefined);
});
