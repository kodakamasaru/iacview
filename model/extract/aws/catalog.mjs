import { CONNECTIONS, PART_TYPES, SERVICE_NODES } from './services.mjs';

// 図にノードとして出すリソースの種類と、種類ごとの読み方（AWS）。ここに無い種類（SG ルールやポリシーなど）は
// ノードにはせず、エッジの「根拠」や詳細パネルの「関連リソース」として出す。
// 表示名やアイコンは持たない（model/derive/aws/display.mjs）。
//
// placement は「どのサブネット・SG に属するか」を読む場所:
//   subnets      : サブネットを直接参照している属性
//   subnetGroup  : サブネットグループ経由（[属性, グループの種類]。グループの subnet_ids を読む）
//   sgs          : セキュリティグループを参照している属性
//   attachments  : 別リソース経由（[種類, 本体を参照する属性]。EFS のマウントターゲットなど）
// networkOnly は、権限ではなくネットワークで届くかどうかで使える相手
// offPath は、実行時にリクエストが通らないもの（デプロイのときだけ使う（role: delivery）、名前解決だけをする、監視や統制）
const CORE = Object.freeze({
  aws_vpc: {},
  aws_internet_gateway: {},
  aws_nat_gateway: { placement: { subnets: ['subnet_id'] } },
  aws_ec2_transit_gateway: {},
  aws_vpn_gateway: {},
  aws_customer_gateway: {},
  aws_dx_gateway: {},
  aws_ec2_client_vpn_endpoint: { placement: { attachments: ['aws_ec2_client_vpn_network_association', 'client_vpn_endpoint_id'] } },
  aws_route53_zone: { offPath: true },
  aws_globalaccelerator_accelerator: {},
  aws_vpc_endpoint: { placement: { subnets: ['subnet_ids'], sgs: ['security_group_ids'] } },
  aws_lb: { networkOnly: true, placement: { subnets: ['subnets', 'subnet_mapping.subnet_id'], sgs: ['security_groups'] } },
  aws_cloudfront_distribution: {},
  aws_instance: { placement: { subnets: ['subnet_id'], sgs: ['vpc_security_group_ids', 'security_groups'] } },
  aws_ecs_service: { placement: { subnets: ['network_configuration.0.subnets'], sgs: ['network_configuration.0.security_groups'] } },
  aws_lambda_function: { placement: { subnets: ['vpc_config.0.subnet_ids'], sgs: ['vpc_config.0.security_group_ids'] } },
  aws_eks_cluster: { placement: { subnets: ['vpc_config.0.subnet_ids'], sgs: ['vpc_config.0.security_group_ids'] } },
  aws_eks_node_group: { placement: { subnets: ['subnet_ids'] } },
  aws_emr_cluster: { placement: { subnets: ['ec2_attributes.0.subnet_id'], sgs: ['ec2_attributes.0.emr_managed_master_security_group'] } },
  aws_mwaa_environment: { placement: { subnets: ['network_configuration.0.subnet_ids'], sgs: ['network_configuration.0.security_group_ids'] } },
  aws_glue_job: {},
  aws_glue_crawler: {},
  aws_athena_workgroup: {},
  aws_quicksight_data_source: {},
  aws_ecr_repository: { offPath: true },
  // サービスが使うタスク定義はサービスの中身なので、単発で起動するものだけをノードにする（nodeIf）
  aws_ecs_task_definition: { nodeIf: (r) => r.usedByService === false },
  aws_batch_job_queue: {},
  aws_batch_compute_environment: { placement: { subnets: ['compute_resources.subnets'], sgs: ['compute_resources.security_group_ids'] } },
  aws_db_instance: { networkOnly: true, placement: { subnetGroup: ['db_subnet_group_name', 'aws_db_subnet_group'], sgs: ['vpc_security_group_ids'] } },
  aws_rds_cluster: { networkOnly: true, placement: { subnetGroup: ['db_subnet_group_name', 'aws_db_subnet_group'], sgs: ['vpc_security_group_ids'] } },
  aws_db_proxy: { networkOnly: true, placement: { subnets: ['vpc_subnet_ids'], sgs: ['vpc_security_group_ids'] } },
  aws_redshift_cluster: { placement: { subnetGroup: ['cluster_subnet_group_name', 'aws_redshift_subnet_group'], sgs: ['vpc_security_group_ids'] } },
  aws_redshiftserverless_workgroup: { placement: { subnets: ['subnet_ids'], sgs: ['security_group_ids'] } },
  aws_opensearch_domain: { placement: { subnets: ['vpc_options.0.subnet_ids'], sgs: ['vpc_options.0.security_group_ids'] } },
  aws_dynamodb_table: {},
  aws_elasticache_replication_group: { networkOnly: true, placement: { subnetGroup: ['subnet_group_name', 'aws_elasticache_subnet_group'], sgs: ['security_group_ids'] } },
  aws_elasticache_cluster: { networkOnly: true, placement: { subnetGroup: ['subnet_group_name', 'aws_elasticache_subnet_group'], sgs: ['security_group_ids'] } },
  aws_s3_bucket: {},
  aws_efs_file_system: { placement: { attachments: ['aws_efs_mount_target', 'file_system_id'] } },
  aws_msk_cluster: { placement: { subnets: ['broker_node_group_info.0.client_subnets'], sgs: ['broker_node_group_info.0.security_groups'] } },
  aws_sqs_queue: {},
  aws_sns_topic: {},
  aws_apigatewayv2_api: {},
  aws_api_gateway_rest_api: {},
  aws_cloudwatch_event_bus: {},
  aws_cloudwatch_event_rule: {},
  aws_scheduler_schedule: {},
  aws_pipes_pipe: {},
  aws_sfn_state_machine: {},
  aws_kinesis_stream: {},
  aws_kinesis_firehose_delivery_stream: {},
  aws_codebuild_project: { offPath: true },
  aws_codepipeline: { offPath: true },
  aws_secretsmanager_secret: {},
  aws_kms_key: {},
  aws_wafv2_web_acl: {},
  aws_cognito_user_pool: {},
  aws_iam_role: {},
});

export const CATALOG = Object.freeze({ ...SERVICE_NODES, ...CORE });

/** 配線の読み方を個別に持たず、書かれた参照から読む種類 */
export const isGenericNode = (resource) => resource.type in CATALOG && !(resource.type in CORE);

// 実体の分類。ノードでない種類も持つ
//   entry            : インターネットからの通信を受ける実体（ロードバランサーや CDN など）
//   network / subnet : 置き場所の枠になるもの
//   internet-gateway / nat : 外との経路の出入口
//   identity         : 権限の主体
//   delivery         : 実行ではなく、デプロイのために使うもの
const ROLE_OF_TYPE = Object.freeze({
  aws_vpc: 'network',
  aws_subnet: 'subnet',
  aws_internet_gateway: 'internet-gateway',
  aws_nat_gateway: 'nat',
  aws_iam_role: 'identity',
  aws_lb: 'entry',
  aws_cloudfront_distribution: 'entry',
  aws_globalaccelerator_accelerator: 'entry',
  aws_apigatewayv2_api: 'entry',
  aws_api_gateway_rest_api: 'entry',
  aws_ecr_repository: 'delivery',
  aws_codebuild_project: 'delivery',
  aws_codepipeline: 'delivery',
});

/** 送信元/送信先チェックを外した EC2 は NAT として動く。サービスが使うタスク定義は、サービスへ届ける途中の成果物 */
export function roleOf(resource) {
  if (resource.type === 'aws_instance' && resource.values.source_dest_check === false) return 'nat';
  if (resource.type === 'aws_ecs_task_definition' && resource.usedByService === true) return 'delivery';
  return ROLE_OF_TYPE[resource.type] ?? SERVICE_NODES[resource.type]?.role;
}

// ノードにはしないが、抽出器が関係や設定として読む種類。ここにも CATALOG にも無い種類は「未対応」として件数を残す
const READ_TYPES = new Set([
  'aws_ecr_repository_policy',
  'aws_kms_key_policy',
  'aws_secretsmanager_secret_policy',
  'aws_alb',
  'aws_alb_listener',
  'aws_alb_listener_rule',
  'aws_alb_target_group',
  'aws_alb_target_group_attachment',
  'aws_api_gateway_base_path_mapping',
  'aws_api_gateway_domain_name',
  'aws_api_gateway_integration',
  'aws_apigatewayv2_api_mapping',
  'aws_apigatewayv2_domain_name',
  'aws_apigatewayv2_integration',
  'aws_apigatewayv2_route',
  'aws_batch_job_definition',
  'aws_cloudwatch_event_target',
  'aws_cloudwatch_log_group',
  'aws_cloudwatch_log_subscription_filter',
  'aws_db_proxy_target',
  'aws_db_subnet_group',
  'aws_default_route_table',
  'aws_dx_gateway_association',
  'aws_ec2_client_vpn_network_association',
  'aws_ec2_transit_gateway_vpc_attachment',
  'aws_efs_mount_target',
  'aws_egress_only_internet_gateway',
  'aws_eip',
  'aws_eip_association',
  'aws_elasticache_subnet_group',
  'aws_globalaccelerator_endpoint_group',
  'aws_globalaccelerator_listener',
  'aws_iam_group_policy',
  'aws_iam_group_policy_attachment',
  'aws_iam_instance_profile',
  'aws_iam_policy',
  'aws_iam_policy_attachment',
  'aws_iam_role_policy',
  'aws_iam_role_policy_attachment',
  'aws_iam_user_policy',
  'aws_iam_user_policy_attachment',
  'aws_lambda_alias',
  'aws_lambda_event_source_mapping',
  'aws_lambda_function_url',
  'aws_lambda_permission',
  'aws_lb_listener',
  'aws_lb_listener_rule',
  'aws_lb_target_group',
  'aws_lb_target_group_attachment',
  'aws_network_interface',
  'aws_rds_cluster_instance',
  'aws_redshift_subnet_group',
  'aws_redshiftserverless_namespace',
  'aws_route',
  'aws_route53_record',
  'aws_route_table',
  'aws_route_table_association',
  'aws_s3_bucket_acl',
  'aws_s3_bucket_lifecycle_configuration',
  'aws_s3_bucket_notification',
  'aws_s3_bucket_policy',
  'aws_s3_bucket_public_access_block',
  'aws_s3_bucket_replication_configuration',
  'aws_s3_bucket_server_side_encryption_configuration',
  'aws_s3_bucket_versioning',
  'aws_secretsmanager_secret_rotation',
  'aws_secretsmanager_secret_version',
  'aws_security_group',
  'aws_security_group_rule',
  'aws_sns_topic_policy',
  'aws_sns_topic_subscription',
  'aws_sqs_queue_policy',
  'aws_ssm_parameter',
  'aws_subnet',
  'aws_vpc_endpoint_service',
  'aws_vpc_peering_connection',
  'aws_vpc_security_group_ingress_rule',
  'aws_vpn_connection',
]);

// 表の行が読み方を持つ種類（配線の表、サブネットグループ、別リソース経由の置き場所）
const READ_BY_ROWS = new Set([
  ...CONNECTIONS.map((c) => c.type),
  ...Object.values(CATALOG).flatMap(({ placement }) => [placement?.subnetGroup?.[1], placement?.attachments?.[0]]).filter(Boolean),
]);

/** このクラウドの種類か */
export const isSupportedType = (type) => type.startsWith('aws_');

/** 抽出器が読む種類か。AWS でも読まない種類は、未対応として件数を残す */
export const readsType = (type) => type in CATALOG || READ_TYPES.has(type) || PART_TYPES.has(type) || READ_BY_ROWS.has(type);

export const isNetworkOnly = (resource) => CATALOG[resource.type]?.networkOnly === true;
export const isOffPath = (resource) => CATALOG[resource.type]?.offPath === true;
export const isGlobalType = (type) => CATALOG[type]?.global === true;

// ノードでなくても、置き場所を決めるのに使うので正本に残す種類
export const STRUCTURAL_TYPES = new Set(['aws_vpc', 'aws_subnet', 'aws_internet_gateway', 'aws_security_group']);

const NAME_KEYS = ['name', 'bucket', 'function_name', 'identifier', 'family', 'cluster_identifier', 'domain_name', 'cluster_name', 'node_group_name', 'alarm_name', 'dashboard_name', 'repository_name', 'application_name', 'environment_name', 'pipeline_name', 'agent_name', 'cluster_id', 'replication_instance_id', 'replication_task_id'];

/** モジュールの中のリソースは名前が "this" などになりがちなので、モジュール名を補う */
function fallbackName(resource) {
  const generic = ['this', 'main', 'default', 'this_new'].includes(resource.name);
  const moduleName = resource.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  const key = resource.address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  const suffix = key ? `[${key[1] ?? key[2]}]` : '';
  return `${generic && moduleName ? moduleName : resource.name}${suffix}`;
}

export function displayName(resource) {
  const v = resource.values;
  const key = NAME_KEYS.find((k) => typeof v[k] === 'string');
  return key ? v[key] : (v.tags?.Name ?? fallbackName(resource));
}

export function isNodeResource(resource) {
  return resource.mode === 'managed' && resource.type in CATALOG && (CATALOG[resource.type].nodeIf?.(resource) ?? true);
}
