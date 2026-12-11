import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';
import { toPlan } from '../../../model/extract/iac/intermediate.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/gcp/deep/plan.json', import.meta.url), 'utf8'));
const facts = extractFacts(plan);
const resource = (id) => facts.resources.find((r) => r.id === id);
const exposure = (id) => resource(id).exposure;
const relations = (type, from) => facts.relations.filter((r) => r.type === type && (!from || r.from === from));
const targets = (type, from) => relations(type, from).map((r) => r.to).sort();
const flow = (from, to) => relations('flow', from).find((r) => r.to === to);

test('場所: ゾーンはリージョンに丸め、マルチリージョンはそのまま、VPC はグローバル', () => {
  const located = extractFacts(toPlan({ resources: [
    { type: 'google_compute_instance', name: 'zone', values: { name: 'zone', zone: 'asia-northeast1-a' } },
    { type: 'google_storage_bucket', name: 'upper', values: { name: 'upper', location: 'ASIA-NORTHEAST1' } },
    { type: 'google_storage_bucket', name: 'dashed', values: { name: 'dashed', location: 'northamerica-northeast2' } },
    { type: 'google_storage_bucket', name: 'multi', values: { name: 'multi', location: 'nam4' } },
  ], generatedFrom: 'test' }), {});
  assert.deepEqual(Object.fromEntries(located.resources.map((r) => [r.name, r.region])), { zone: 'asia-northeast1', upper: 'asia-northeast1', dashed: 'northamerica-northeast2', multi: 'NAM4' });
  assert.equal(resource('google_compute_network.vpc').region, 'global');
  assert.equal(resource('google_compute_instance.locked').region, 'us-central1');
  assert.equal(resource('google_storage_bucket.legacy').region, 'NAM4');
  assert.equal(resource('google_storage_bucket.assets').region, 'asia-northeast1');
  assert.equal(resource('google_container_cluster.closed').region, 'asia-northeast1');
});

test('場所: google-beta は自分の provider の region、project はリソースの属性を優先する', () => {
  assert.equal(resource('google_api_gateway_gateway.gw').region, 'europe-west1');
  assert.equal(resource('google_storage_bucket.elsewhere').account, 'other-project');
  assert.equal(resource('google_storage_bucket.assets').account, 'deep-project');
});

test('グローバルな VPC とマルチリージョンのバケットは、リージョンの枠に入らない', () => {
  const { network, unified } = deriveModel(facts).views;
  assert.ok(network.parents['google_compute_network.vpc'].endsWith(':global'));
  assert.ok(unified.parents['google_storage_bucket.legacy'].endsWith(':NAM4'));
  assert.deepEqual(unified.nodes.filter((id) => id.endsWith(':us-central1')), [], 'VPC の枠に入るリソースだけのリージョン');
  assert.ok(unified.nodes.some((id) => id.endsWith(':global')));
});

test('置き場所: URL・名前で書いたネットワークも、参照と同じ', () => {
  assert.deepEqual(targets('in-network', 'google_compute_subnetwork.tokyo'), ['google_compute_network.vpc']);
  assert.deepEqual(targets('in-network', 'google_compute_subnetwork.iowa'), ['google_compute_network.vpc']);
  assert.deepEqual(targets('in-subnet', 'google_compute_instance.worker'), ['google_compute_subnetwork.iowa']);
});

test('置き場所: MIG はテンプレート、ノードプールはクラスタから受け継ぐ', () => {
  assert.deepEqual(targets('in-subnet', 'google_compute_region_instance_group_manager.app'), ['google_compute_subnetwork.tokyo']);
  assert.deepEqual(targets('in-subnet', 'google_container_node_pool.open'), ['google_compute_subnetwork.tokyo']);
  assert.deepEqual(targets('in-network', 'google_alloydb_instance.open'), ['google_compute_network.vpc']);
});

test('ファイアウォール: 対象なしは全インスタンス、タグとサービスアカウントで実体に解決する', () => {
  assert.ok(targets('in-firewall', 'google_compute_instance.worker').includes('google_compute_firewall.everyone_http'));
  assert.ok(targets('in-firewall', 'google_compute_instance.web').includes('google_compute_firewall.web_ssh'));
  assert.ok(!targets('in-firewall', 'google_compute_instance.locked').includes('google_compute_firewall.web_ssh'));
  assert.ok(targets('in-firewall', 'google_compute_instance.worker').includes('google_compute_firewall.tag_to_tag'));
  assert.deepEqual(relations('firewall-allow').filter((r) => r.to === 'google_compute_firewall.disabled' || r.to === 'google_compute_firewall.egress'), []);
  const edge = deriveModel(facts).views.network.edges.find((e) => e.source === 'google_compute_instance.web' && e.target === 'google_compute_instance.worker');
  assert.equal(edge.label, 'tcp/9000');
});

test('公開: 外部アドレスとファイアウォールの許可がそろったときだけ', () => {
  assert.equal(exposure('google_compute_instance.web'), 'public');
  assert.equal(exposure('google_compute_region_instance_group_manager.app'), 'public');
  assert.equal(exposure('google_compute_instance.worker'), 'private');
  assert.equal(exposure('google_compute_instance.locked'), 'private', '優先度の高い拒否');
  assert.equal(exposure('google_compute_instance.default_network'), 'unknown', 'plan の外のネットワーク');
});

test('公開: Cloud Run は ingress と誰でも呼べる権限の両方', () => {
  assert.equal(exposure('google_cloud_run_v2_service.internal'), 'private');
  assert.equal(exposure('google_cloudfunctions2_function.hook'), 'public');
});

test('公開: GKE の制御プレーン、データベース', () => {
  assert.equal(exposure('google_container_cluster.open'), 'public');
  assert.equal(exposure('google_container_cluster.closed'), 'private');
  assert.equal(exposure('google_sql_database_instance.private'), 'private');
  assert.equal(exposure('google_sql_database_instance.narrow'), 'private');
  assert.equal(exposure('google_alloydb_instance.open'), 'public');
  assert.equal(exposure('google_redis_instance.cache'), 'private');
});

test('公開: バケットの公開防止、レガシー ACL、データセットの access、IAM のポリシー', () => {
  assert.equal(exposure('google_storage_bucket.locked'), undefined);
  assert.equal(exposure('google_storage_bucket.legacy'), 'public');
  assert.equal(relations('internet-access').find((r) => r.to === 'google_storage_bucket.legacy').detail.via, 'acl');
  assert.equal(exposure('google_bigquery_dataset.shared'), 'public');
  assert.equal(exposure('google_secret_manager_secret.policed'), 'public');
  assert.equal(exposure('google_pubsub_topic.events'), 'public');
});

test('ロードバランサー: 外部の転送ルールが入口で、部品をたどってバックエンドに届く', () => {
  const rule = 'google_compute_global_forwarding_rule.site';
  assert.equal(exposure(rule), 'public');
  assert.equal(resource(rule).role, 'entry');
  assert.equal(resource(rule).variant, 'external');
  assert.equal(flow(rule, 'google_compute_region_instance_group_manager.app').detail.label, 'バックエンド');
  assert.ok(flow(rule, 'google_storage_bucket.assets'));
  assert.ok(flow(rule, 'google_cloud_run_v2_service.internal'));
  assert.equal(flow(rule, 'google_compute_security_policy.armor').detail.label, '適用');
  assert.equal(exposure('google_compute_forwarding_rule.internal'), 'private');
  const model = deriveModel(facts);
  assert.equal(model.views.network.edges.find((e) => e.source === 'internet' && e.target === rule).label, 'tcp/80');
  assert.equal(model.nodes.find((n) => n.id === rule).kind, 'グローバル外部 LB');
  assert.equal(model.nodes.find((n) => n.id === 'google_compute_forwarding_rule.internal').kind, '内部 LB');
});

test('権限: サービスアカウントは実行の主体で、書き方によらず解決する', () => {
  assert.deepEqual(targets('runs-as', 'google_compute_instance.web'), ['google_service_account.web']);
  assert.deepEqual(targets('runs-as', 'google_compute_region_instance_group_manager.app'), ['google_service_account.worker']);
  assert.deepEqual(targets('runs-as', 'google_cloudfunctions2_function.hook'), ['google_service_account.worker']);
  assert.deepEqual(targets('runs-as', 'google_container_node_pool.open'), ['google_service_account.worker']);
});

test('権限: 基本ロールは preset で all、ほかの定義済みロールは unknown', () => {
  const grant = (id) => relations('grant').find((r) => r.id.includes(id));
  assert.deepEqual(grant('@google_project_iam_binding.owner').detail.scope, { targets: 'all', actions: 'all' });
  assert.equal(grant('@google_project_iam_binding.owner').from, 'principal:user:root@example.com');
  assert.deepEqual(grant('@google_folder_iam_member.folder').detail.scope, { targets: 'all', actions: 'all' });
  assert.deepEqual(grant('@google_project_iam_member.viewer').detail.scope, { targets: 'unknown', actions: 'unknown' });
  assert.deepEqual(grant('@google_project_iam_member.limited_owner').detail.scope, { targets: 'unknown', actions: 'unknown' }, '条件付き');
});

test('権限: 個別の対象、カスタムロール、binding、policy', () => {
  const to = (target) => relations('grant').filter((r) => r.to === target);
  assert.deepEqual(to('google_storage_bucket.uniform').map((r) => r.from).sort(), ['google_service_account.web', 'principal:google_project.other', 'principal:user:alice@example.com']);
  assert.deepEqual(to('google_storage_bucket.assets')[0].detail.actions, ['storage:objects.get', 'storage:objects.list']);
  assert.deepEqual(to('google_storage_bucket.assets')[0].detail.scope, { targets: 'listed', actions: 'listed' });
  assert.deepEqual(to('google_secret_manager_secret.policed').map((r) => [r.from, r.detail.actions[0]]), [['google_service_account.worker', 'roles/secretmanager.admin']]);
  assert.deepEqual(to('google_secret_manager_secret.token').map((r) => r.from), ['google_service_account.web'], '名前で書いた対象');
  assert.deepEqual(to('google_service_account.worker').map((r) => r.from), ['google_service_account.web'], 'なりすましの権限');
  assert.deepEqual(to('any:*').map((r) => r.from), ['google_service_account.worker'], 'プロジェクトのカスタムロール');
});

test('配線: 向きの決まったものは表のラベルで、同じ組の参照の線を出さない', () => {
  assert.equal(flow('google_pubsub_topic.events', 'google_pubsub_subscription.push').detail.label, '配信');
  assert.equal(flow('google_pubsub_subscription.push', 'google_pubsub_topic.events'), undefined);
  assert.equal(flow('google_pubsub_topic.events', 'google_cloudfunctions2_function.hook').detail.label, '起動');
  assert.equal(flow('google_cloud_scheduler_job.tick', 'google_pubsub_topic.events').detail.label, '起動');
  assert.equal(flow('google_logging_project_sink.audit', 'google_storage_bucket.locked').detail.label, 'ログ出力');
  assert.equal(flow('google_cloud_run_v2_service.internal', 'google_storage_bucket.assets').detail.label, '参照');
});

test('イメージの置き場所はデプロイの視点に出す', () => {
  assert.deepEqual(targets('uses-image', 'google_cloud_run_v2_service.internal'), ['google_artifact_registry_repository.images']);
  assert.equal(flow('google_cloud_run_v2_service.internal', 'google_artifact_registry_repository.images'), undefined);
  const { deploy } = deriveModel(facts).views;
  assert.ok(deploy.edges.some((e) => e.source === 'google_artifact_registry_repository.images'));
});

test('読めないものは unknown として評価器に渡る', () => {
  const unevaluated = evaluate(facts).filter((x) => x.severity === 'unevaluated').map((x) => x.target);
  assert.deepEqual(unevaluated.sort(), ['google_compute_instance.default_network', 'google_secret_manager_secret.encoded']);
});

test('公開: IPv6 の外部アドレスと ::/0 の全開放は、IPv4 と別に読む', () => {
  assert.equal(exposure('google_compute_instance.ipv6_only'), 'public');
  assert.equal(exposure('google_compute_instance.ipv4_behind_v6_deny'), 'public', '::/0 の拒否は IPv4 の許可を隠さない');
});

test('ファイアウォール: plan の外のサービスアカウントも、メールアドレスで当たる', () => {
  assert.equal(exposure('google_compute_instance.outside_account'), 'public');
});

test('公開: ACL のリソースごとの書き方と、データセットの別リソース', () => {
  assert.equal(exposure('google_storage_bucket.default_object_acl'), 'public');
  assert.equal(exposure('google_storage_bucket.object_acl'), 'public');
  assert.equal(exposure('google_bigquery_dataset.separate_access'), 'public');
});

test('公開: GKE のエンドポイントの設定', () => {
  assert.equal(exposure('google_container_cluster.narrow'), 'private', '承認済みネットワークあり');
  assert.equal(exposure('google_container_cluster.ip_off'), 'private', 'IP のエンドポイントなし');
  assert.equal(exposure('google_container_cluster.dns_open'), 'public', '外部 DNS エンドポイント');
});

test('定数の members は読める値で、誰でも呼べる権限が無ければ private', () => {
  assert.equal(exposure('google_cloud_run_v2_service.members_only'), 'private');
});

test('値が未確定の policy_data は、読めないとして unknown にする', () => {
  assert.equal(exposure('google_secret_manager_secret.encoded'), 'unknown');
});

test('インターフェースごと未確定なら、全開放のルールがあっても公開と言わない', () => {
  const vm = { type: 'google_compute_instance', name: 'dyn', address: 'google_compute_instance.dyn', mode: 'managed' };
  const net = { address: 'google_compute_network.n', type: 'google_compute_network', name: 'n', mode: 'managed' };
  const fw = { address: 'google_compute_firewall.f', type: 'google_compute_firewall', name: 'f', mode: 'managed' };
  const toNet = { references: ['google_compute_network.n.id', 'google_compute_network.n'] };
  const dynamic = extractFacts({
    configuration: { root_module: { resources: [{ ...net, expressions: {} }, { ...fw, expressions: { network: toNet } }, { ...vm, expressions: { network_interface: [{ network: toNet }] } }] } },
    resource_changes: [
      { ...vm, change: { after: {}, after_unknown: { network_interface: true } } },
      { ...net, change: { after: { name: 'n' }, after_unknown: {} } },
      { ...fw, change: { after: { name: 'f', source_ranges: ['0.0.0.0/0'], allow: [{ protocol: 'tcp', ports: ['22'] }] }, after_unknown: {} } },
    ],
  });
  assert.equal(dynamic.resources.find((r) => r.id === vm.address).exposure, 'unknown');
});

test('読めないプロバイダはない', () => {
  assert.deepEqual(facts.meta.unsupported, {});
});
