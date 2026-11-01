import { SERVICE_NODES } from './services.mjs';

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

/** このクラウドの種類か。ほかのプロバイダのリソースは読めない */
export const isSupportedType = (type) => type.startsWith('aws_');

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
  const key = NAME_KEYS.find((k) => typeof v[k] === 'string' && v[k] !== '(sensitive)');
  return key ? v[key] : (v.tags?.Name ?? fallbackName(resource));
}

export function isNodeResource(resource) {
  return resource.mode === 'managed' && resource.type in CATALOG && (CATALOG[resource.type].nodeIf?.(resource) ?? true);
}
