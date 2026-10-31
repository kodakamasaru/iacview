// 全リソース許可（Resource: * と、全リソースが対象の AWS 管理ポリシー）を、ロールごと・サービスごとにまとめる。
//   - Resource: "*" の許可（ログ出力などの基本の実行権限は除く）
//   - 全リソースが対象の AWS 管理ポリシー（中身は plan に無いので、よく使うものを表で持つ）
// 図では、個々のリソースではなく「サービス全体」への太い線にする。権限を絞った構成なら線は出ず、
// 全リソース許可が多い構成ほど太い線が増える（インフラの状態がそのまま図の見やすさに出る）。
import { NOISE_ACTION, actionLabel, weakerBasis } from '../catalog.mjs';

/** 組み合わせた正本の関係の確度（不確かなほう）と、推定が混じっていればその規則 */
function basisOf(relations) {
  const basis = relations.map((r) => r.basis).reduce(weakerBasis);
  return basis === 'inferred' ? { basis, rule: relations.find((r) => r.basis === 'inferred').rule } : { basis };
}

/**
 * 全リソースが対象の AWS 管理ポリシー。service: '*' はすべてのサービス、access: all / read / invoke
 * サービス用の基本のポリシー（AWSLambdaBasicExecutionRole など）と、表に無いポリシーは全リソース許可として扱わない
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

function scopeLabel({ service, access }) {
  const all = service === '*';
  if (access === 'read') return `${all ? '*' : service}:読み取り`;
  if (access === 'invoke') return `${service}:呼び出し`;
  return `${all ? '*' : service}:*`;
}

/** Resource: "*" の許可を、ロール × サービスにまとめる（Action も * なら、すべてのサービス） */
function wildcardGrants(f) {
  const entries = f
    .relations('allow')
    .filter((r) => r.to === 'any:*')
    .flatMap((r) =>
      r.detail.actions
        .filter((a) => !NOISE_ACTION.test(a))
        .map((action) => ({ role: r.from, service: action === '*' ? '*' : action.split(':')[0], action, relation: r })),
    );
  const groups = Map.groupBy(entries, (e) => `${e.role}|${e.service}`);
  return [...groups.values()].map((group) => {
    const { role, service } = group[0];
    const actions = [...new Set(group.map((e) => e.action))];
    const relations = [...new Map(group.map((e) => [e.relation.id, e.relation])).values()];
    return {
      role,
      service,
      access: 'all',
      label: service === '*' ? scopeLabel({ service, access: 'all' }) : actionLabel(actions),
      actions,
      ...basisOf(relations),
      via: relations.map((r) => r.id),
      evidence: relations.flatMap((r) => r.evidence),
    };
  });
}

/** 全リソースが対象の AWS 管理ポリシー */
function managedGrants(f) {
  return f.relations('managed-policy').flatMap((r) => {
    const name = r.to.replace(/^managed:/, '');
    const scope = MANAGED_SCOPE[name];
    if (!scope) return [];
    return [{ role: r.from, service: scope.service, access: scope.access, label: `${scopeLabel(scope)}（${name}）`, actions: [], ...basisOf([r]), via: [r.id], evidence: r.evidence }];
  });
}

/**
 * @param {ReturnType<import('./lookup.mjs').lookup>} f 正本の索引
 * @returns {Array<{ role: string, service: string, access: string, label: string, actions: string[], basis: string, rule?: string, via: string[], evidence: object[] }>}
 *   service: IAM のサービス名（s3 など）。'*' はすべてのサービス
 */
export function broadGrants(f) {
  return [...wildcardGrants(f), ...managedGrants(f)];
}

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

/** 何を許可しているか分かっている AWS 管理ポリシーか（全リソース許可の表にあるもの・基本の実行権限だけのもの） */
export function isKnownManagedPolicy(name) {
  return Object.hasOwn(MANAGED_SCOPE, name) || BASE_MANAGED.has(name);
}

/** 全リソース許可の行き先のノード ID（サービス全体 / AWS 全体） */
export function scopeNodeId(service) {
  return `all:${service}`;
}
