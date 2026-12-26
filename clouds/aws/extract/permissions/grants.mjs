import { ANY_TARGET } from '../../../../model/schema.mjs';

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

const MANAGED_FOR_RUNNING_SERVICES = new Set([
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

const MANAGED_WITHOUT_DATA_ACCESS = new Set([
  'AWSLambdaBasicExecutionRole',
  'AWSLambdaVPCAccessExecutionRole',
  'AWSLambdaENIManagementAccess',
  'AmazonECSTaskExecutionRolePolicy',
  'AmazonSSMManagedInstanceCore',
  'AWSXRayDaemonWriteAccess',
  'CloudWatchAgentServerPolicy',
]);

const isAllActions = (action) => action === '*' || /^[^:]+:\*$/.test(action);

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

function managedDetail(name) {
  const table = MANAGED_SCOPE[name];
  const level = name === 'AdministratorAccess' ? 'all' : 'unknown';
  return {
    scope: { targets: level, actions: level },
    actions: [],
    services: table ? [table.service] : [],
    access: table?.access ?? (MANAGED_FOR_RUNNING_SERVICES.has(name) ? 'service' : undefined),
    builtin: true,
    known: Object.hasOwn(MANAGED_SCOPE, name) || MANAGED_WITHOUT_DATA_ACCESS.has(name),
  };
}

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

export function operationsOf(actions) {
  return { operations: Object.fromEntries(actions.map((a) => [a, operationOf(a)])), operationsBasis: 'inferred' };
}

const opaqueDetail = () => ({ scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [], known: false, unread: true });

export function grantDetail({ target, actions, patterned, managed, customer, targetsUnread, excludedTargets = [], excludedActions = [] }) {
  if (customer) return opaqueDetail();
  if (managed) return managedDetail(managed);
  const scope = { targets: scopeOfTargets(target, patterned, targetsUnread), actions: scopeOfActions(actions) };
  return { scope, ...(Object.values(scope).includes('unknown') ? { unread: true } : {}), actions, services: [...new Set(actions.map(serviceOf))], ...operationsOf(actions), ...(excludedTargets.length ? { excludedTargets } : {}), ...(excludedActions.length ? { excludedActions } : {}) };
}
