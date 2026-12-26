import { SERVICE_DISPLAY } from './services.mjs';
import { awsActions } from './actions.mjs';

const shortType = (type) => type.replace(/^aws_/, '');

const CORE_DISPLAY = Object.freeze({
  aws_vpc: { kind: 'VPC', category: 'network', icon: 'aws-vpc' },
  aws_internet_gateway: { kind: 'Internet Gateway', category: 'network', stage: 'entry', icon: 'aws-internet-gateway', plumbing: true },
  aws_nat_gateway: { kind: 'NAT Gateway', category: 'network', stage: 'entry', icon: 'aws-nat-gateway', plumbing: true },
  aws_ec2_transit_gateway: { kind: 'Transit Gateway', category: 'network', icon: 'aws-transit-gateway' },
  aws_vpn_gateway: { kind: 'VPN Gateway', category: 'network', icon: 'aws-vpn-gateway', plumbing: true },
  aws_customer_gateway: { kind: 'Customer Gateway', category: 'network', icon: 'aws-customer-gateway' },
  aws_dx_gateway: { kind: 'Direct Connect Gateway', category: 'network', icon: 'aws-direct-connect' },
  aws_ec2_client_vpn_endpoint: { kind: 'Client VPN', category: 'network', icon: 'aws-client-vpn' },
  aws_route53_zone: { kind: 'Route 53', category: 'network', icon: 'aws-route53' },
  aws_globalaccelerator_accelerator: { kind: 'Global Accelerator', category: 'network', icon: 'aws-global-accelerator' },
  aws_vpc_endpoint: { kind: 'VPC Endpoint', category: 'network', stage: 'entry', icon: 'aws-vpc-endpoint', plumbing: true },
  aws_lb: { kind: 'ALB', category: 'network', stage: 'entry' },
  'aws_lb.application': { kind: 'ALB', category: 'network', stage: 'entry', icon: 'aws-alb' },
  'aws_lb.network': { kind: 'NLB', category: 'network', stage: 'entry', icon: 'aws-nlb' },
  aws_cloudfront_distribution: { kind: 'CloudFront', category: 'network', stage: 'entry', icon: 'aws-cloudfront' },
  aws_instance: { kind: 'EC2', category: 'compute', stage: 'compute', icon: 'aws-ec2' },
  aws_ecs_service: { family: 'ECS', kind: 'ECS Service', category: 'compute', stage: 'compute', icon: 'aws-ecs' },
  aws_lambda_function: { kind: 'Lambda', category: 'compute', stage: 'compute', icon: 'aws-lambda' },
  aws_eks_cluster: { family: 'EKS', kind: 'EKS', category: 'compute', icon: 'aws-eks' },
  aws_eks_node_group: { family: 'EKS', kind: 'EKS ノードグループ', category: 'compute', icon: 'aws-eks' },
  aws_emr_cluster: { kind: 'EMR', category: 'compute', icon: 'aws-emr' },
  aws_mwaa_environment: { kind: 'MWAA', category: 'compute', stage: 'trigger', icon: 'aws-mwaa' },
  aws_glue_job: { family: 'Glue', kind: 'Glue ジョブ', category: 'compute', icon: 'aws-glue' },
  aws_glue_crawler: { family: 'Glue', kind: 'Glue クローラー', category: 'compute', icon: 'aws-glue' },
  aws_athena_workgroup: { kind: 'Athena', category: 'compute', icon: 'aws-athena' },
  aws_quicksight_data_source: { kind: 'QuickSight', category: 'compute', icon: 'aws-quicksight' },
  aws_ecr_repository: { section: 'delivery', kind: 'ECR', category: 'compute', stage: 'support', icon: 'aws-ecr' },
  aws_ecs_task_definition: { family: 'ECS', kind: 'ECS タスク定義', category: 'compute', stage: 'compute', icon: 'aws-ecs' },
  aws_batch_job_queue: { family: 'Batch', kind: 'Batch ジョブキュー', category: 'compute', stage: 'trigger', icon: 'aws-batch' },
  aws_batch_compute_environment: { family: 'Batch', kind: 'Batch 実行環境', category: 'compute', stage: 'compute', icon: 'aws-batch' },
  aws_db_instance: { kind: 'RDS', category: 'database', stage: 'storage', icon: 'aws-rds' },
  aws_rds_cluster: { kind: 'Aurora', category: 'database', stage: 'storage', icon: 'aws-aurora' },
  aws_db_proxy: { kind: 'RDS Proxy', category: 'database', stage: 'storage', icon: 'aws-rds-proxy' },
  aws_redshift_cluster: { family: 'Redshift', kind: 'Redshift', category: 'database', icon: 'aws-redshift' },
  aws_redshiftserverless_workgroup: { family: 'Redshift', kind: 'Redshift Serverless', category: 'database', icon: 'aws-redshift' },
  aws_opensearch_domain: { kind: 'OpenSearch', category: 'database', icon: 'aws-opensearch' },
  aws_dynamodb_table: { kind: 'DynamoDB', category: 'database', stage: 'storage', icon: 'aws-dynamodb' },
  aws_elasticache_replication_group: { kind: 'ElastiCache', category: 'database', stage: 'storage', icon: 'aws-elasticache' },
  aws_elasticache_cluster: { kind: 'ElastiCache', category: 'database', stage: 'storage', icon: 'aws-elasticache' },
  aws_s3_bucket: { kind: 'S3', category: 'storage', stage: 'storage', icon: 'aws-s3' },
  aws_efs_file_system: { kind: 'EFS', category: 'storage', stage: 'storage', icon: 'aws-efs' },
  aws_msk_cluster: { kind: 'MSK', category: 'messaging', icon: 'aws-msk' },
  aws_sqs_queue: { kind: 'SQS', category: 'messaging', stage: 'trigger', icon: 'aws-sqs' },
  aws_sns_topic: { kind: 'SNS', category: 'messaging', stage: 'trigger', icon: 'aws-sns' },
  aws_apigatewayv2_api: { kind: 'API Gateway', category: 'messaging', stage: 'entry', icon: 'aws-api-gateway' },
  aws_api_gateway_rest_api: { kind: 'API Gateway (REST)', category: 'messaging', stage: 'entry', icon: 'aws-api-gateway' },
  aws_cloudwatch_event_bus: { family: 'EventBridge', kind: 'EventBridge Bus', category: 'messaging', stage: 'trigger', icon: 'aws-eventbridge-bus' },
  aws_cloudwatch_event_rule: { family: 'EventBridge', kind: 'EventBridge Rule', category: 'messaging', stage: 'trigger', icon: 'aws-eventbridge-rule' },
  aws_scheduler_schedule: { family: 'EventBridge', kind: 'EventBridge Scheduler', category: 'messaging', stage: 'trigger', icon: 'aws-eventbridge-scheduler' },
  aws_pipes_pipe: { family: 'EventBridge', kind: 'EventBridge Pipes', category: 'messaging', stage: 'trigger', icon: 'aws-eventbridge-pipes' },
  aws_sfn_state_machine: { kind: 'Step Functions', category: 'messaging', stage: 'trigger', icon: 'aws-step-functions' },
  aws_kinesis_stream: { kind: 'Kinesis Data Streams', category: 'messaging', stage: 'trigger', icon: 'aws-kinesis' },
  aws_kinesis_firehose_delivery_stream: { kind: 'Data Firehose', category: 'messaging', stage: 'trigger', icon: 'aws-firehose' },
  aws_codebuild_project: { section: 'delivery', family: 'CI/CD', kind: 'CodeBuild', category: 'compute', stage: 'support', icon: 'aws-codebuild' },
  aws_codepipeline: { section: 'delivery', family: 'CI/CD', kind: 'CodePipeline', category: 'compute', stage: 'support', icon: 'aws-codepipeline' },
  aws_secretsmanager_secret: { kind: 'Secrets Manager', category: 'security', stage: 'support', icon: 'aws-secrets-manager' },
  aws_kms_key: { kind: 'KMS Key', category: 'security', stage: 'support', icon: 'aws-kms' },
  aws_wafv2_web_acl: { kind: 'WAF', category: 'security', stage: 'entry', icon: 'aws-waf' },
  aws_cognito_user_pool: { kind: 'Cognito', category: 'security', stage: 'entry', icon: 'aws-cognito' },
  aws_iam_role: { kind: 'IAM Role', category: 'security', icon: 'aws-iam-role' },
});

const AWS_DISPLAY = Object.freeze({ ...SERVICE_DISPLAY, ...CORE_DISPLAY });

const SERVICE_NAME = Object.freeze({
  acm: 'ACM', apigateway: 'API Gateway', backup: 'AWS Backup', batch: 'AWS Batch', ce: 'Cost Explorer', cloudfront: 'CloudFront', cloudtrail: 'CloudTrail', codebuild: 'CodeBuild', codedeploy: 'CodeDeploy', codepipeline: 'CodePipeline', 'cognito-idp': 'Cognito',
  dynamodb: 'DynamoDB', ec2: 'EC2', ecr: 'ECR', ecs: 'ECS', eks: 'EKS', elasticloadbalancing: 'ロードバランサー', es: 'OpenSearch', events: 'EventBridge',
  firehose: 'Data Firehose', glue: 'Glue', iam: 'IAM', kinesis: 'Kinesis', kms: 'KMS', lambda: 'Lambda', logs: 'CloudWatch Logs', rds: 'RDS', redshift: 'Redshift',
  'rds-db': 'RDS の接続', s3: 'S3', secretsmanager: 'Secrets Manager', ses: 'SES', shield: 'Shield', sns: 'SNS', sqs: 'SQS', ssm: 'Systems Manager',
  ssmmessages: 'Systems Manager の接続', states: 'Step Functions', 'waf-regional': 'WAF Classic', wafv2: 'WAF',
});

const AWS_INDEX_FACETS = Object.freeze({
  accountKind: 'Account',
  labels: { place: 'VPC・サブネット', region: 'リージョン', account: 'アカウント', firewall: 'セキュリティグループ', role: 'IAM ロール' },
  outside: 'VPC外',
});

const ICON_OF_PRINCIPAL = Object.freeze({
  s3: 'aws-s3', lambda: 'aws-lambda', 'ecs-tasks': 'aws-ecs', sns: 'aws-sns', sqs: 'aws-sqs', apigateway: 'aws-api-gateway', events: 'aws-eventbridge-rule',
  scheduler: 'aws-eventbridge-scheduler', states: 'aws-step-functions', ec2: 'aws-ec2', rds: 'aws-rds', codebuild: 'aws-codebuild', codepipeline: 'aws-codepipeline',
  cloudfront: 'aws-cloudfront', pipes: 'aws-eventbridge-pipes', firehose: 'aws-firehose', logs: 'aws-cloudwatch', eks: 'aws-eks', pods: 'aws-eks', backup: 'aws-backup-vault',
});

const KIND_OF_PRINCIPAL = Object.freeze([
  [/\.amazonaws\.com(?:\.cn)?$/, 'サービス'],
  [/:user\//, 'ユーザー'],
  [/:role\//, 'ロール'],
  [/:root$|^\d{12}$/, 'アカウント'],
  [/:(?:oidc|saml)-provider\/|^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/, 'ID プロバイダ'],
]);

const SERVICE_OF_PRINCIPAL = Object.freeze({ 'ecs-tasks': 'ecs', 'pods.eks': 'eks', 'scheduler': 'events', 'vpc-flow-logs': 'logs' });
const ISSUER = Object.freeze({ 'token.actions.githubusercontent.com': { name: 'GitHub Actions', kind: 'GitHub' } });

const MANAGED_PURPOSE = Object.freeze({
  AWSBackupServiceRolePolicyForBackup: ['バックアップ取得'],
  AWSBackupServiceRolePolicyForRestores: ['バックアップ復元'],
  AWSBackupServiceRolePolicyForS3Backup: ['S3 のバックアップ取得'],
  AWSBackupServiceRolePolicyForS3Restore: ['S3 のバックアップ復元'],
  AWSCodeDeployRoleForECS: ['ECS へのデプロイ'],
  AWSGlueServiceRole: ['Glue の実行'],
  AWSLambdaBasicExecutionRole: ['ログ出力'],
  AWSLambdaENIManagementAccess: ['VPC 接続'],
  AWSLambdaVPCAccessExecutionRole: ['ログ出力', 'VPC 接続'],
  AWSXRayDaemonWriteAccess: ['トレース送信'],
  AmazonEBSCSIDriverPolicy: ['EBS ボリュームの管理'],
  AmazonECSInfrastructureRolePolicyForLoadBalancers: ['ロードバランサーの管理'],
  AmazonECSTaskExecutionRolePolicy: ['イメージ取得', 'ログ出力'],
  AmazonEKSClusterPolicy: ['EKS クラスターの管理'],
  AmazonEKSWorkerNodePolicy: ['EKS ノードの接続'],
  AmazonEKS_CNI_Policy: ['Pod のネットワーク設定'],
  AmazonSSMManagedInstanceCore: ['サーバーの遠隔管理'],
  CloudWatchAgentServerPolicy: ['メトリクスとログの送信'],
});

const EVERYONE = 'すべての相手';

function trusted(name) {
  if (name === '*') return { name: EVERYONE, kind: EVERYONE };
  const service = name.match(/^(.+)\.amazonaws\.com(?:\.cn)?$/)?.[1];
  if (service) {
    const id = SERVICE_OF_PRINCIPAL[service] ?? service;
    const kind = SERVICE_NAME[id] ?? service;
    return { name: `すべての ${kind}`, kind, service: id };
  }
  const identity = name.match(/^arn:[^:]+:iam::(\d{12}):(role|user)\/(?:.*\/)?([^/]+)$/);
  if (identity) return { name: `${identity[3]}（${identity[1]}）`, kind: identity[2] === 'role' ? 'ロール' : 'ユーザー' };
  const account = name.match(/^arn:[^:]+:iam::(\d{12}):root$/)?.[1] ?? name.match(/^\d{12}$/)?.[0];
  if (account) return { name: account, kind: 'AWS アカウント' };
  const issuer = name.replace(/^arn:[^:]+:iam::\d{12}:(?:oidc|saml)-provider\//, '');
  return ISSUER[issuer] ?? { name: issuer, kind: issuer === name && !KIND_OF_PRINCIPAL.at(-1)[0].test(name) ? '主体' : '外部 ID' };
}

function principal(name) {
  const kind = KIND_OF_PRINCIPAL.find(([shape]) => shape.test(name))?.[1] ?? '主体';
  return { kind, icon: ICON_OF_PRINCIPAL[name.split('.')[0]] ?? 'aws-iam', trusted: trusted(name) };
}

export const awsDisplay = Object.freeze({
  name: 'aws',
  owns: (type) => type.startsWith('aws_'),
  rows: AWS_DISPLAY,
  facets: AWS_INDEX_FACETS,
  frameIcons: Object.freeze({
    account: 'aws-account',
    region: 'aws-region',
    'public-subnet': 'aws-public-subnet',
    'private-subnet': 'aws-private-subnet',
    subnet: 'aws-private-subnet',
    preset: 'aws-iam-permissions',
    wildcard: 'aws-iam-permissions',
    'permission-scope': 'aws-iam-permissions',
  }),
  actions: awsActions,
  shortType,
  principal,
  serviceName: (service) => SERVICE_NAME[service] ?? service,
  policyUrl: (name) => `https://docs.aws.amazon.com/aws-managed-policy/latest/reference/${name}.html`,
  managedPurposes: (name) => MANAGED_PURPOSE[name] ?? [],
});
