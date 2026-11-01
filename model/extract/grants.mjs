// 抽出（権限の範囲）: AWS の権限の書き方を読み、「どのサービスのどの操作が無制限か」の事実にする。
// 管理ポリシーの中身は plan に無いので、よく使うものを表で持つ。良し悪しは決めない（evaluate/ が決める）。
import { NOISE_ACTION } from './aws/catalog.mjs';

/**
 * 全リソースが対象の AWS 管理ポリシー。service: '*' はすべてのサービス、access: all / read / invoke
 * サービス用の基本のポリシーと、表に無いポリシーは全リソース許可として扱わない
 */
const MANAGED_SCOPE = Object.freeze({
  AdministratorAccess: { service: '*', access: 'all' },
  PowerUserAccess: { service: '*', access: 'all' },
  ReadOnlyAccess: { service: '*', access: 'read' },
  AmazonS3FullAccess: { service: 's3', access: 'all' },
  AmazonS3ReadOnlyAccess: { service: 's3', access: 'read' },
  AmazonDynamoDBFullAccess: { service: 'dynamodb', access: 'all' },
  AmazonDynamoDBReadOnlyAccess: { service: 'dynamodb', access: 'read' },
  AmazonSQSFullAccess: { service: 'sqs', access: 'all' },
  AmazonSQSReadOnlyAccess: { service: 'sqs', access: 'read' },
  AmazonSNSFullAccess: { service: 'sns', access: 'all' },
  AmazonSNSReadOnlyAccess: { service: 'sns', access: 'read' },
  AmazonKinesisFullAccess: { service: 'kinesis', access: 'all' },
  AmazonKinesisReadOnlyAccess: { service: 'kinesis', access: 'read' },
  SecretsManagerReadWrite: { service: 'secretsmanager', access: 'all' },
  AmazonSSMFullAccess: { service: 'ssm', access: 'all' },
  AmazonSSMReadOnlyAccess: { service: 'ssm', access: 'read' },
  CloudWatchLogsFullAccess: { service: 'logs', access: 'all' },
  CloudWatchLogsReadOnlyAccess: { service: 'logs', access: 'read' },
  AmazonECS_FullAccess: { service: 'ecs', access: 'all' },
  AmazonEC2ContainerRegistryFullAccess: { service: 'ecr', access: 'all' },
  AmazonEC2ContainerRegistryPowerUser: { service: 'ecr', access: 'all' },
  AmazonEC2ContainerRegistryReadOnly: { service: 'ecr', access: 'read' },
  AWSLambda_FullAccess: { service: 'lambda', access: 'all' },
  AWSLambda_ReadOnlyAccess: { service: 'lambda', access: 'read' },
  AWSLambdaRole: { service: 'lambda', access: 'invoke' },
  AWSStepFunctionsFullAccess: { service: 'states', access: 'all' },
  AmazonRDSFullAccess: { service: 'rds', access: 'all' },
  AmazonRDSReadOnlyAccess: { service: 'rds', access: 'read' },
  AmazonEventBridgeFullAccess: { service: 'events', access: 'all' },
});

// 基本の実行権限だけの AWS 管理ポリシー（ログ出力・ENI の作成・ECR からの取得など）。データには触れないことが分かっている
const BASE_MANAGED = new Set([
  'AWSLambdaBasicExecutionRole',
  'AWSLambdaVPCAccessExecutionRole',
  'AWSLambdaENIManagementAccess',
  'AmazonECSTaskExecutionRolePolicy',
  'AmazonSSMManagedInstanceCore',
  'AWSXRayDaemonWriteAccess',
  'CloudWatchAgentServerPolicy',
]);

const isWholeService = (action) => action === '*' || /^[^:]+:\*$/.test(action);

/**
 * 許可のうち、範囲が無制限の操作。Resource: * なら基本の実行権限を除く全操作、個別のリソースなら操作が * のものだけ
 * @returns {Array<{ service: string, action: string }>}
 */
export function unrestrictedActions(target, actions) {
  return actions
    .filter((action) => !NOISE_ACTION.test(action) && (target === 'any:*' || isWholeService(action)))
    .map((action) => ({ service: action === '*' ? '*' : action.split(':')[0], action }));
}

/** @returns {{ scope: { service: string, access: string } | null, known: boolean }} */
export function managedPolicyScope(name) {
  return { scope: MANAGED_SCOPE[name] ?? null, known: Object.hasOwn(MANAGED_SCOPE, name) || BASE_MANAGED.has(name) };
}
