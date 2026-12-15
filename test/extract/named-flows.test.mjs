import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../model/extract/facts.mjs';
import { reference, toPlan } from '../../model/extract/iac/intermediate.mjs';

const node = (type, name, expressions = {}) => ({ type, name, values: {}, expressions });
const to = (address) => reference([`${address}.id`, address]);
const flowsOf = (resources) =>
  extractFacts(toPlan({ generatedFrom: 'test', resources }))
    .relations.filter((r) => r.type === 'flow')
    .map((r) => `${r.from} -> ${r.to}: ${r.detail.label}`);

test('入れ子の道筋で書いた配線は、その道筋の参照だけを読む', () => {
  const flows = flowsOf([
    node('aws_db_instance', 'main'),
    node('aws_redshift_cluster', 'dw'),
    node('aws_quicksight_data_source', 'rds', { parameters: [{ rds: [{ instance_id: to('aws_db_instance.main') }] }] }),
  ]);
  assert.deepEqual(
    flows.filter((f) => f.startsWith('aws_quicksight_data_source.rds')),
    ['aws_quicksight_data_source.rds -> aws_db_instance.main: データソース'],
  );
});

test('AWS: デッドレター・Lambda@Edge・PrivateLink・リストア元を線にする', () => {
  const flows = flowsOf([
    node('aws_sqs_queue', 'dlq'),
    node('aws_cloudwatch_event_bus', 'bus', { dead_letter_config: [{ arn: to('aws_sqs_queue.dlq') }] }),
    node('aws_lambda_function', 'edge'),
    node('aws_cloudfront_distribution', 'cdn', { default_cache_behavior: [{ lambda_function_association: [{ lambda_arn: to('aws_lambda_function.edge') }] }] }),
    node('aws_vpc_endpoint_service', 'svc'),
    node('aws_vpc_endpoint', 'ep', { service_name: reference(['aws_vpc_endpoint_service.svc.service_name', 'aws_vpc_endpoint_service.svc']) }),
    node('aws_dynamodb_table', 'old'),
    node('aws_dynamodb_table', 'new', { restore_source_table_arn: to('aws_dynamodb_table.old') }),
  ]);
  [
    'aws_cloudwatch_event_bus.bus -> aws_sqs_queue.dlq: デッドレター',
    'aws_cloudfront_distribution.cdn -> aws_lambda_function.edge: Lambda@Edge',
    'aws_vpc_endpoint.ep -> aws_vpc_endpoint_service.svc: PrivateLink',
    'aws_dynamodb_table.old -> aws_dynamodb_table.new: リストア元',
  ].forEach((line) => assert.ok(flows.includes(line), `${line}\n${flows.join('\n')}`));
});

test('Azure: 鍵・ストレージ・ログの出力先を、名前の付いた線にする', () => {
  const flows = flowsOf([
    node('azurerm_key_vault_key', 'cmk'),
    node('azurerm_storage_account', 'data'),
    node('azurerm_log_analytics_workspace', 'logs'),
    node('azurerm_container_app_environment', 'env', { log_analytics_workspace_id: to('azurerm_log_analytics_workspace.logs') }),
    node('azurerm_cosmosdb_account', 'db', { key_vault_key_id: to('azurerm_key_vault_key.cmk') }),
    node('azurerm_eventhub_namespace', 'hub'),
    node('azurerm_batch_account', 'batch', { storage_account_id: to('azurerm_storage_account.data') }),
  ]);
  [
    'azurerm_container_app_environment.env -> azurerm_log_analytics_workspace.logs: ログ出力',
    'azurerm_cosmosdb_account.db -> azurerm_key_vault_key.cmk: 暗号化',
    'azurerm_batch_account.batch -> azurerm_storage_account.data: ストレージ',
  ].forEach((line) => assert.ok(flows.includes(line), `${line}\n${flows.join('\n')}`));
});

test('GCP: KMS の鍵を暗号化の線にし、同じ組に参照の線を重ねない', () => {
  const flows = flowsOf([node('google_kms_crypto_key', 'key'), node('google_storage_bucket', 'data', { encryption: [{ default_kms_key_name: to('google_kms_crypto_key.key') }] })]);
  assert.deepEqual(flows, ['google_storage_bucket.data -> google_kms_crypto_key.key: 暗号化']);
});

test('同じ種類を指す参照には、指す先で決まる名前を付けない', () => {
  const flows = flowsOf([
    node('aws_sfn_state_machine', 'child'),
    node('aws_sfn_state_machine', 'parent', { definition_source: [{ state_machine_arn: to('aws_sfn_state_machine.child') }] }),
    node('aws_cloudwatch_metric_alarm', 'base'),
    node('aws_cloudwatch_metric_alarm', 'copy', { alarm_name: to('aws_cloudwatch_metric_alarm.base') }),
  ]);
  assert.deepEqual(flows.filter((f) => !f.endsWith(': 参照')), []);
});

test('指す先で決まる名前は、属性の名前がその種類を指すときだけ付ける', () => {
  const flows = flowsOf([
    node('aws_kms_key', 'key'),
    node('aws_backup_vault', 'vault'),
    node('aws_sqs_queue', 'jobs', { kms_master_key_id: to('aws_kms_key.key') }),
    node('aws_backup_plan', 'plan', { rule: [{ copy_action: [{ destination_vault_arn: to('aws_backup_vault.vault') }] }] }),
    node('aws_cloudformation_stack', 'stack', { parameters: to('aws_kms_key.key') }),
  ]);
  [
    'aws_sqs_queue.jobs -> aws_kms_key.key: 暗号化',
    'aws_backup_plan.plan -> aws_backup_vault.vault: バックアップ',
    'aws_cloudformation_stack.stack -> aws_kms_key.key: 参照',
  ].forEach((line) => assert.ok(flows.includes(line), `${line}\n${flows.join('\n')}`));
});

test('IoT ルールのエラーの宛先・App Service プラン・呼び出す関数を線にする', () => {
  const flows = flowsOf([
    node('aws_sqs_queue', 'errors'),
    node('aws_kinesis_firehose_delivery_stream', 'stream'),
    node('aws_iot_topic_rule', 'rule', { firehose: [{ delivery_stream_name: to('aws_kinesis_firehose_delivery_stream.stream') }], error_action: [{ sqs: [{ queue_url: to('aws_sqs_queue.errors') }] }] }),
    node('azurerm_service_plan', 'plan'),
    node('azurerm_linux_web_app', 'web', { service_plan_id: to('azurerm_service_plan.plan') }),
    node('google_cloudfunctions_function', 'fn'),
    node('google_cloud_scheduler_job', 'job', { http_target: [{ oidc_token: [{}], function_name: to('google_cloudfunctions_function.fn') }] }),
  ]);
  [
    'aws_iot_topic_rule.rule -> aws_sqs_queue.errors: IoT ルールのエラー',
    'aws_iot_topic_rule.rule -> aws_kinesis_firehose_delivery_stream.stream: IoT ルール',
    'google_cloud_scheduler_job.job -> google_cloudfunctions_function.fn: 呼び出し',
    'azurerm_linux_web_app.web -> azurerm_service_plan.plan: App Service プラン',
  ].forEach((line) => assert.ok(flows.includes(line), `${line}\n${flows.join('\n')}`));
});

test('OpenSearch のマスターユーザーにした IAM ロールは、ドメインへの権限になる', () => {
  const facts = extractFacts(
    toPlan({
      generatedFrom: 'test',
      resources: [
        node('aws_iam_role', 'admin'),
        node('aws_opensearch_domain', 'search', { advanced_security_options: [{ master_user_options: [{ master_user_arn: to('aws_iam_role.admin') }] }] }),
      ],
    }),
  );
  const grants = facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.from} -> ${r.to}: ${r.detail.actions.join(',')}`);
  assert.deepEqual(grants, ['aws_iam_role.admin -> aws_opensearch_domain.search: master_user']);
});

test('識別子でない属性（Lambda のコードを置く s3_bucket）は、指す先の種類で名前を付けない', () => {
  const flows = flowsOf([node('aws_s3_bucket', 'code'), node('aws_lambda_function', 'fn', { s3_bucket: to('aws_s3_bucket.code') })]);
  assert.ok(!flows.some((f) => f.startsWith('aws_lambda_function.fn') && !f.endsWith(': 参照')), flows.join('\n'));
});

test('SSM パラメータの値に書いたリソースは、パラメータの値の線になる', () => {
  const flows = flowsOf([node('aws_sqs_queue', 'jobs'), node('aws_ssm_parameter', 'queue', { value: reference(['aws_sqs_queue.jobs.url', 'aws_sqs_queue.jobs']) })]);
  assert.deepEqual(flows, ['aws_ssm_parameter.queue -> aws_sqs_queue.jobs: パラメータの値']);
});
