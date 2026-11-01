// 表示器（AWS）: 種類ごとの表示名・分類・段・アイコン。図の見せ方だけで、判定はしない。
//   kind     : 図の表示名
//   category : 色分けと、stage が無いときの段を決める分類
//   stage    : 配置の段（display.mjs の STAGES）。無ければ category から決める
//   icon     : viewer/public/icons/ のファイル名
//   plumbing : 自分の行を持たず、入っている枠の一番上の行に置く配管
//   section  : 索引の機能。無ければ役割とカテゴリから決める
//   family   : 索引で隣に並べるサービスの呼び方（種類が複数あるサービスだけ）
// aws_lb は variant ごとの行を引く（aws_lb.application など）。
import { SERVICE_DISPLAY } from './services.mjs';

/** 表示名の表に無い種類の呼び方 */
const shortType = (type) => type.replace(/^aws_/, '');

const CORE_DISPLAY = Object.freeze({
  aws_vpc: { kind: 'VPC', category: 'network', icon: 'vpc' },
  aws_internet_gateway: { kind: 'Internet Gateway', category: 'network', stage: 'entry', icon: 'internet-gateway', plumbing: true },
  aws_nat_gateway: { kind: 'NAT Gateway', category: 'network', stage: 'entry', icon: 'nat-gateway', plumbing: true },
  aws_ec2_transit_gateway: { kind: 'Transit Gateway', category: 'network', icon: 'transit-gateway' },
  aws_vpn_gateway: { kind: 'VPN Gateway', category: 'network', icon: 'vpn-gateway', plumbing: true },
  aws_customer_gateway: { kind: 'Customer Gateway', category: 'network', icon: 'customer-gateway' },
  aws_dx_gateway: { kind: 'Direct Connect Gateway', category: 'network', icon: 'direct-connect' },
  aws_ec2_client_vpn_endpoint: { kind: 'Client VPN', category: 'network', icon: 'client-vpn' },
  aws_route53_zone: { kind: 'Route 53', category: 'network', icon: 'route53' },
  aws_globalaccelerator_accelerator: { kind: 'Global Accelerator', category: 'network', icon: 'global-accelerator' },
  aws_vpc_endpoint: { kind: 'VPC Endpoint', category: 'network', stage: 'entry', icon: 'vpc-endpoint', plumbing: true },
  aws_lb: { kind: 'ALB', category: 'network', stage: 'entry' },
  'aws_lb.application': { kind: 'ALB', category: 'network', stage: 'entry', icon: 'alb' },
  'aws_lb.network': { kind: 'NLB', category: 'network', stage: 'entry', icon: 'nlb' },
  aws_cloudfront_distribution: { kind: 'CloudFront', category: 'network', stage: 'entry', icon: 'cloudfront' },
  aws_instance: { kind: 'EC2', category: 'compute', stage: 'compute', icon: 'ec2' },
  aws_ecs_service: { family: 'ECS', kind: 'ECS Service', category: 'compute', stage: 'compute', icon: 'ecs' },
  aws_lambda_function: { kind: 'Lambda', category: 'compute', stage: 'compute', icon: 'lambda' },
  aws_eks_cluster: { family: 'EKS', kind: 'EKS', category: 'compute', icon: 'eks' },
  aws_eks_node_group: { family: 'EKS', kind: 'EKS ノードグループ', category: 'compute', icon: 'eks' },
  aws_emr_cluster: { kind: 'EMR', category: 'compute', icon: 'emr' },
  aws_mwaa_environment: { kind: 'MWAA', category: 'compute', stage: 'trigger', icon: 'mwaa' },
  aws_glue_job: { family: 'Glue', kind: 'Glue ジョブ', category: 'compute', icon: 'glue' },
  aws_glue_crawler: { family: 'Glue', kind: 'Glue クローラー', category: 'compute', icon: 'glue' },
  aws_athena_workgroup: { kind: 'Athena', category: 'compute', icon: 'athena' },
  aws_quicksight_data_source: { kind: 'QuickSight', category: 'compute', icon: 'quicksight' },
  aws_ecr_repository: { section: 'delivery', kind: 'ECR', category: 'compute', stage: 'support', icon: 'ecr' },
  aws_ecs_task_definition: { family: 'ECS', kind: 'ECS タスク定義', category: 'compute', stage: 'compute', icon: 'ecs' },
  aws_batch_job_queue: { family: 'Batch', kind: 'Batch ジョブキュー', category: 'compute', stage: 'trigger', icon: 'batch' },
  aws_batch_compute_environment: { family: 'Batch', kind: 'Batch 実行環境', category: 'compute', stage: 'compute', icon: 'batch' },
  aws_db_instance: { kind: 'RDS', category: 'database', stage: 'storage', icon: 'rds' },
  aws_rds_cluster: { kind: 'Aurora', category: 'database', stage: 'storage', icon: 'aurora' },
  aws_db_proxy: { kind: 'RDS Proxy', category: 'database', stage: 'storage', icon: 'rds-proxy' },
  aws_redshift_cluster: { family: 'Redshift', kind: 'Redshift', category: 'database', icon: 'redshift' },
  aws_redshiftserverless_workgroup: { family: 'Redshift', kind: 'Redshift Serverless', category: 'database', icon: 'redshift' },
  aws_opensearch_domain: { kind: 'OpenSearch', category: 'database', icon: 'opensearch' },
  aws_dynamodb_table: { kind: 'DynamoDB', category: 'database', stage: 'storage', icon: 'dynamodb' },
  aws_elasticache_replication_group: { kind: 'ElastiCache', category: 'database', stage: 'storage', icon: 'elasticache' },
  aws_elasticache_cluster: { kind: 'ElastiCache', category: 'database', stage: 'storage', icon: 'elasticache' },
  aws_s3_bucket: { kind: 'S3', category: 'storage', stage: 'storage', icon: 's3' },
  aws_efs_file_system: { kind: 'EFS', category: 'storage', stage: 'storage', icon: 'efs' },
  aws_msk_cluster: { kind: 'MSK', category: 'messaging', icon: 'msk' },
  aws_sqs_queue: { kind: 'SQS', category: 'messaging', stage: 'trigger', icon: 'sqs' },
  aws_sns_topic: { kind: 'SNS', category: 'messaging', stage: 'trigger', icon: 'sns' },
  aws_apigatewayv2_api: { kind: 'API Gateway', category: 'messaging', stage: 'entry', icon: 'api-gateway' },
  aws_api_gateway_rest_api: { kind: 'API Gateway (REST)', category: 'messaging', stage: 'entry', icon: 'api-gateway' },
  aws_cloudwatch_event_bus: { family: 'EventBridge', kind: 'EventBridge Bus', category: 'messaging', stage: 'trigger', icon: 'eventbridge-bus' },
  aws_cloudwatch_event_rule: { family: 'EventBridge', kind: 'EventBridge Rule', category: 'messaging', stage: 'trigger', icon: 'eventbridge-rule' },
  aws_scheduler_schedule: { family: 'EventBridge', kind: 'EventBridge Scheduler', category: 'messaging', stage: 'trigger', icon: 'eventbridge-scheduler' },
  aws_pipes_pipe: { family: 'EventBridge', kind: 'EventBridge Pipes', category: 'messaging', stage: 'trigger', icon: 'eventbridge-pipes' },
  aws_sfn_state_machine: { kind: 'Step Functions', category: 'messaging', stage: 'trigger', icon: 'step-functions' },
  aws_kinesis_stream: { kind: 'Kinesis Data Streams', category: 'messaging', stage: 'trigger', icon: 'kinesis' },
  aws_kinesis_firehose_delivery_stream: { kind: 'Data Firehose', category: 'messaging', stage: 'trigger', icon: 'firehose' },
  aws_codebuild_project: { section: 'delivery', family: 'CI/CD', kind: 'CodeBuild', category: 'compute', stage: 'support', icon: 'codebuild' },
  aws_codepipeline: { section: 'delivery', family: 'CI/CD', kind: 'CodePipeline', category: 'compute', stage: 'support', icon: 'codepipeline' },
  aws_secretsmanager_secret: { kind: 'Secrets Manager', category: 'security', stage: 'support', icon: 'secrets-manager' },
  aws_kms_key: { kind: 'KMS Key', category: 'security', stage: 'support', icon: 'kms' },
  aws_wafv2_web_acl: { kind: 'WAF', category: 'security', stage: 'entry', icon: 'waf' },
  aws_cognito_user_pool: { kind: 'Cognito', category: 'security', stage: 'entry', icon: 'cognito' },
  aws_iam_role: { kind: 'IAM Role', category: 'security', icon: 'iam-role' },
});

export const AWS_DISPLAY = Object.freeze({ ...SERVICE_DISPLAY, ...CORE_DISPLAY });

// 索引の絞り込みの呼び方。outside はネットワークの外
const AWS_INDEX_FACETS = Object.freeze({
  accountKind: 'Account',
  labels: { place: 'VPC・サブネット', region: 'リージョン', account: 'アカウント', firewall: 'セキュリティグループ', role: 'IAM ロール' },
  outside: 'VPC外',
});

// サービスプリンシパル（s3.amazonaws.com など）はそのサービスのアイコンにする
const ICON_OF_PRINCIPAL = Object.freeze({
  s3: 's3', lambda: 'lambda', 'ecs-tasks': 'ecs', sns: 'sns', sqs: 'sqs', apigateway: 'api-gateway', events: 'eventbridge-rule',
  scheduler: 'eventbridge-scheduler', states: 'step-functions', ec2: 'ec2', rds: 'rds', codebuild: 'codebuild', codepipeline: 'codepipeline',
  cloudfront: 'cloudfront', pipes: 'eventbridge-pipes', firehose: 'firehose', logs: 'iam',
});

function principalIcon(name) {
  return ICON_OF_PRINCIPAL[name.split('.')[0]] ?? 'iam';
}

export const awsDisplay = Object.freeze({
  owns: (type) => type.startsWith('aws_'),
  rows: AWS_DISPLAY,
  facets: AWS_INDEX_FACETS,
  shortType,
  principalIcon,
});
