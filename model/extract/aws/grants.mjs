import { ANY_TARGET } from '../../schema.mjs';
// 抽出（権限）: AWS の権限の書き方を読み、対象と操作の範囲（all / pattern / listed / unknown）を事実にする。
// * の書き方をそのまま範囲に変換するだけで、サービスの意味は解釈せず、絞り込まない。良し悪しは evaluate/ が決める。

/**
 * 全リソースが対象の AWS 管理ポリシー。service: '*' はすべてのサービス、access: all / read / invoke。
 * 図のサービス単位の線と根拠の文言に使う。判定には使わない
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

// サービス自身を動かすための AWS 管理ポリシー。中身は plan に無いが、用途は名前で決まっている（呼び方は表示器の表）
const SERVICE_MANAGED = new Set([
  'AWSBackupServiceRolePolicyForBackup',
  'AWSBackupServiceRolePolicyForRestores',
  'AWSBackupServiceRolePolicyForS3Backup',
  'AWSBackupServiceRolePolicyForS3Restore',
  'AWSCodeDeployRoleForECS',
  'AWSGlueServiceRole',
  'AWSLambdaBasicExecutionRole',
  'AWSLambdaENIManagementAccess',
  'AWSLambdaVPCAccessExecutionRole',
  'AWSXRayDaemonWriteAccess',
  'AmazonEBSCSIDriverPolicy',
  'AmazonECSInfrastructureRolePolicyForLoadBalancers',
  'AmazonECSTaskExecutionRolePolicy',
  'AmazonEKSClusterPolicy',
  'AmazonEKSWorkerNodePolicy',
  'AmazonEKS_CNI_Policy',
  'AmazonSSMManagedInstanceCore',
  'CloudWatchAgentServerPolicy',
]);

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

const isAllActions = (action) => action === '*' || /^[^:]+:\*$/.test(action);

/** 書かれた操作の範囲。all は * と s3:*、pattern は s3:Get* のように * を含むもの */
function scopeOfActions(actions) {
  if (!actions.length) return 'unknown';
  if (actions.some(isAllActions)) return 'all';
  return actions.some((a) => a.includes('*')) ? 'pattern' : 'listed';
}

function scopeOfTargets(target, patterned, targetsUnread) {
  if (targetsUnread) return 'unknown';
  if (target === ANY_TARGET) return 'all';
  return patterned ? 'pattern' : 'listed';
}

const serviceOf = (action) => (action === '*' ? '*' : action.split(':')[0]);

/** 中身が plan に無い管理ポリシー。範囲を言えるのは、全権限と決まっている AdministratorAccess だけ */
function managedDetail(name) {
  const table = MANAGED_SCOPE[name];
  const level = name === 'AdministratorAccess' ? 'all' : 'unknown';
  return {
    scope: { targets: level, actions: level },
    actions: [],
    services: table ? [table.service] : [],
    access: table?.access ?? (SERVICE_MANAGED.has(name) ? 'service' : undefined),
    builtin: true,
    known: Object.hasOwn(MANAGED_SCOPE, name) || BASE_MANAGED.has(name),
  };
}

// 操作の種類。操作名の動詞から決める手順で、読めない動詞は unknown にする
const OPERATION_OF_VERB = Object.freeze([
  ['permission', /^(Pass|Assume|Attach|Detach)|Polic(y|ies)$|Permissions?$|Grants?$/],
  ['read', /^(Get|Describe|List|Query|Scan|Search|Select|Read|Receive|Lookup|Head|Check|BatchGet|BatchCheck|ESHttpGet|ESHttpHead|Decrypt|Download)/],
  ['invoke', /^(Invoke|Start|Stop|Run|Execute|Submit|Generate|Encrypt|Use(?=[A-Z])|connect)/],
  ['write', /^(Put|Update|Delete|Create|Modify|Send|Publish|Upload|Initiate|Complete|Abort|Set|Add|Remove|Register|Deregister|Associate|Disassociate|Admin|Tag|Untag|Batch|ESHttp|Write)/],
]);

function operationOf(action) {
  if (isAllActions(action)) return 'all';
  const verb = action.split(':').pop();
  return OPERATION_OF_VERB.find(([, pattern]) => pattern.test(verb))?.[0] ?? 'unknown';
}

/** 操作ごとの種類。動詞から決めるので推定（grant の basis とは別の確度） */
export function operationsOf(actions) {
  return { operations: Object.fromEntries(actions.map((a) => [a, operationOf(a)])), operationsBasis: 'inferred' };
}

/** 中身が読めないポリシー。名前が AWS 管理ポリシーと同じでも、範囲は言えない */
const opaqueDetail = () => ({ scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [], known: false });

/** 権限 1 件を、クラウドによらない grant の detail にする */
export function grantDetail({ target, actions, patterned, managed, customer, targetsUnread, excludedTargets = [], excludedActions = [] }) {
  if (customer) return opaqueDetail();
  if (managed) return managedDetail(managed);
  return { scope: { targets: scopeOfTargets(target, patterned, targetsUnread), actions: scopeOfActions(actions) }, actions, services: [...new Set(actions.map(serviceOf))], ...operationsOf(actions), ...(excludedTargets.length ? { excludedTargets } : {}), ...(excludedActions.length ? { excludedActions } : {}) };
}
