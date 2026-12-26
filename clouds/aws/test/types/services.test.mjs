import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../../iac/intermediate.mjs';
import { buildModel } from '../../../../test/support/inputs/input.mjs';

const plan = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../test/fixtures/services/plan.json', import.meta.url)), 'utf8'));
const facts = extractFacts(plan);
const model = buildModel(plan);
const resource = (id) => facts.resources.find((r) => r.id === id);
const flows = (view) => model.views[view].edges.filter((e) => (e.layer ?? 'data') === 'data').map((e) => `${e.source} -> ${e.target}: ${e.label}`);
const related = (type, id) => facts.relations.filter((r) => r.type === type && r.from === id).map((r) => r.to);

test('サブネットグループ経由の種類は、グループのサブネットと SG に置かれる', () => {
  ['aws_docdb_cluster.main', 'aws_neptune_cluster.main', 'aws_memorydb_cluster.main', 'aws_dax_cluster.main', 'aws_dms_replication_instance.main'].forEach((id) => {
    assert.deepEqual(related('in-subnet', id).toSorted(), ['aws_subnet.data_a', 'aws_subnet.data_c'], id);
    assert.deepEqual(related('in-firewall', id), ['aws_security_group.data'], id);
  });
});

test('既定の読み方は、入れ子の属性のサブネットと SG も置き場所にする', () => {
  assert.deepEqual(related('in-subnet', 'aws_transfer_server.private'), ['aws_subnet.data_a']);
  assert.deepEqual(related('in-firewall', 'aws_transfer_server.private'), ['aws_security_group.data']);
  assert.deepEqual(related('in-subnet', 'aws_autoscaling_group.app').toSorted(), ['aws_subnet.data_a', 'aws_subnet.data_c']);
});

test('vpc_id だけを指す種類は、VPC の枠に入る', () => {
  assert.equal(model.views.unified.parents['aws_egress_only_internet_gateway.main'], 'aws_vpc.main');
});

test('値としてサブネットや SG を持つだけの種類は、そこに置かない', () => {
  assert.deepEqual(related('in-firewall', 'aws_ssm_parameter.sg'), []);
  assert.deepEqual(related('in-network', 'aws_flow_log.main').length, 1);
});

test('表に書いた配線は向きとラベルが付き、同じ組の参照の線は引かない', () => {
  const edges = flows('flow');
  [
    'aws_appsync_graphql_api.public -> aws_lambda_function.resolver: データソース',
    'aws_iot_topic_rule.main -> aws_lambda_function.resolver: IoT ルール',
    'aws_elb.public -> aws_instance.app: ターゲット',
    'aws_lb.app -> aws_autoscaling_group.app: ターゲット',
    'aws_instance.app -> aws_ebs_volume.main: ボリューム',
    'aws_eks_cluster.main -> aws_eks_fargate_profile.main: Fargate プロファイル',
  ].forEach((edge) => assert.ok(edges.includes(edge), edge));
  assert.ok(!edges.some((e) => e.startsWith('aws_eks_fargate_profile.main -> aws_eks_cluster.main')));
});

test('部品を経由した配線は、部品の先の本体につなぐ', () => {
  const edges = flows('flow');
  [
    'aws_s3_bucket.from -> aws_datasync_task.main: 転送元',
    'aws_datasync_task.main -> aws_s3_bucket.to: 転送先',
    'aws_docdb_cluster.main -> aws_dms_replication_task.main: 移行元',
    'aws_dms_replication_task.main -> aws_neptune_cluster.main: 移行先',
  ].forEach((edge) => assert.ok(edges.includes(edge), edge));
});

test('設定だけで決まる公開の状態を読む', () => {
  const exposures = {
    'aws_appsync_graphql_api.public': 'public',
    'aws_appsync_graphql_api.private': 'private',
    'aws_apprunner_service.public': 'public',
    'aws_apprunner_service.private': 'private',
    'aws_transfer_server.public': 'public',
    'aws_transfer_server.private': 'private',
    'aws_mq_broker.public': 'public',
    'aws_elb.public': 'public',
    'aws_elb.internal': 'private',
  };
  Object.entries(exposures).forEach(([id, state]) => assert.equal(resource(id).exposure, state, id));
});

test('インターネットに向いた入口にだけ、Internet からの線を引く', () => {
  const inbound = model.views.unified.edges.filter((e) => e.layer === 'data' && e.source === 'internet').map((e) => e.target);
  ['aws_elb.public', 'aws_appsync_graphql_api.public', 'aws_apprunner_service.public', 'aws_transfer_server.public'].forEach((id) => assert.ok(inbound.includes(id), id));
  ['aws_elb.internal', 'aws_appsync_graphql_api.private', 'aws_apprunner_service.private', 'aws_transfer_server.private', 'aws_mq_broker.public'].forEach((id) => assert.ok(!inbound.includes(id), id));
});

test('入口の種類は指摘されず、入口でない公開はそのまま指摘される', () => {
  const warned = model.findings.filter((f) => f.rule === 'internet-reachable' && f.severity === 'warning').map((f) => f.target);
  assert.ok(warned.includes('aws_mq_broker.public'));
  assert.ok(!warned.includes('aws_elb.public'));
  assert.ok(!warned.includes('aws_appsync_graphql_api.public'));
});

test('ネストした実行ロールを runs-as に読む', () => {
  assert.deepEqual(related('runs-as', 'aws_apprunner_service.public'), ['aws_iam_role.app']);
  assert.deepEqual(related('runs-as', 'aws_eks_fargate_profile.main'), ['aws_iam_role.app']);
});

test('運用の種類は索引の運用にだけ出し、NW と処理フローには置かない', () => {
  const operations = ['aws_cloudwatch_metric_alarm.errors', 'aws_backup_plan.main', 'aws_backup_vault.main', 'aws_flow_log.main', 'aws_ssm_parameter.sg', 'aws_synthetics_canary.main'];
  const node = (id) => model.nodes.find((n) => n.id === id);
  operations.forEach((id) => {
    assert.equal(node(id).section, 'operations', id);
    assert.ok(model.views.index.nodes.includes(id), id);
    assert.ok(!model.views.unified.nodes.includes(id), id);
    assert.ok(!model.views.flow.nodes.includes(id), id);
    assert.ok(!model.views.unified.edges.some((e) => e.source === id || e.target === id), id);
  });
});

test('部品はノードにせず、本体の関連リソースに出す', () => {
  assert.equal(resource('aws_appsync_datasource.fn'), undefined);
  const api = model.nodes.find((n) => n.id === 'aws_appsync_graphql_api.public');
  assert.ok(api.related.includes('aws_appsync_datasource.fn'));
  assert.ok(!model.views.index.nodes.includes('aws_cloudwatch_log_group.app'));
  assert.ok(!model.views.index.nodes.includes('aws_backup_selection.main'));
});

test('ゲートウェイ型のロードバランサーは、専用の表示になる', () => {
  const lb = model.nodes.find((n) => n.id === 'aws_lb.gateway');
  assert.equal(lb.kind, 'GWLB');
  assert.equal(lb.icon, 'aws-gwlb');
});

test('別のリソースで sensitive の文字列は、ノードの属性でも伏せる', () => {
  const resource = (address, type, values, extra = {}) => ({ address, type, name: address.split('.')[1], mode: 'managed', values, ...extra });
  const secret = '123456789012';
  const planned = [resource('aws_ssm_parameter.account', 'aws_ssm_parameter', { value: secret }, { sensitive_values: { value: true } }), resource('aws_glue_catalog_database.lake', 'aws_glue_catalog_database', { name: 'lake', catalog_id: secret }, { sensitive_values: {} })];
  const planWithSecret = { configuration: { root_module: { resources: planned.map(({ address, type, name, mode }) => ({ address, type, name, mode, expressions: {} })) } }, planned_values: { root_module: { resources: planned } } };
  const glue = extractFacts(planWithSecret).configs['aws_glue_catalog_database.lake'];
  assert.ok(!JSON.stringify(glue).includes(secret));
});

test('区切りの多いリージョンの名前も読む', () => {
  const planWithRegion = { configuration: { root_module: { resources: [{ address: 'aws_sqs_queue.q', type: 'aws_sqs_queue', name: 'q', mode: 'managed', expressions: {} }] } }, planned_values: { root_module: { resources: [{ address: 'aws_sqs_queue.q', type: 'aws_sqs_queue', name: 'q', mode: 'managed', values: { name: 'q', region: 'us-gov-west-1' } }] } } };
  const facts = extractFacts(planWithRegion);
  assert.equal(facts.resources[0].region, 'us-gov-west-1');
  assert.equal(facts.meta.region, 'us-gov-west-1');
});

test('属性の名前で、暗号化・ターゲット・監視などの線を引く', () => {
  const node = (type, name, expressions = {}) => ({ type, name, values: {}, expressions });
  const facts = extractFacts(toPlan({
    generatedFrom: 'test',
    resources: [
      node('aws_kms_key', 'data'),
      node('aws_sns_topic', 'alerts'),
      node('aws_secretsmanager_secret', 'db'),
      node('aws_elb', 'classic'),
      node('aws_vpc_endpoint', 'api'),
      node('aws_api_gateway_rest_api', 'private', { endpoint_configuration: [{ vpc_endpoint_ids: reference(['aws_vpc_endpoint.api.id', 'aws_vpc_endpoint.api']) }] }),
      node('aws_glue_catalog_database', 'lake'),
      node('aws_cloudwatch_metric_alarm', 'errors'),
      node('aws_ecs_service', 'app', { load_balancer: [{ elb_name: reference(['aws_elb.classic.name', 'aws_elb.classic']) }], alarms: [{ alarm_names: reference(['aws_cloudwatch_metric_alarm.errors.alarm_name', 'aws_cloudwatch_metric_alarm.errors']) }] }),
      node('aws_glue_crawler', 'lake', { catalog_target: [{ database_name: reference(['aws_glue_catalog_database.lake.name', 'aws_glue_catalog_database.lake']) }] }),
      node('aws_db_instance', 'main', { kms_key_id: reference(['aws_kms_key.data.arn', 'aws_kms_key.data']), master_user_secret_kms_key_id: reference(['aws_kms_key.data.arn', 'aws_kms_key.data']) }),
      node('aws_lambda_function', 'fn', { dead_letter_config: [{ target_arn: reference(['aws_sns_topic.alerts.arn', 'aws_sns_topic.alerts']) }], environment: [{ variables: { SECRET: reference(['aws_secretsmanager_secret.db.arn', 'aws_secretsmanager_secret.db']) } }] }),
    ],
  }));
  const flows = facts.relations.filter((r) => r.type === 'flow').map((r) => `${r.from} -> ${r.to}: ${r.detail.label}`);
  ['aws_db_instance.main -> aws_kms_key.data: 暗号化', 'aws_elb.classic -> aws_ecs_service.app: ターゲット', 'aws_cloudwatch_metric_alarm.errors -> aws_ecs_service.app: 監視', 'aws_vpc_endpoint.api -> aws_api_gateway_rest_api.private: プライベート接続', 'aws_glue_crawler.lake -> aws_glue_catalog_database.lake: カタログ'].forEach((line) => assert.ok(flows.includes(line), `${line}\n${flows.join('\n')}`));
  assert.equal(flows.filter((line) => line.startsWith('aws_db_instance.main -> aws_kms_key.data')).length, 1);
});
