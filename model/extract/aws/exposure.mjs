// 抽出（公開の状態）: インターネットから届くかを、AWS の規則で解決して事実にする。
// 「届く」は、外部アドレス・IGW への経路・SG の許可がすべてそろった状態。どれかが読めなければ unknown にする。
// 誰にでも許可したポリシー・ACL、認証なしの URL も、届くものとして記録する。良し悪しは決めない（evaluate/ が決める）。
import { referencing, refsOfType, resourcesOfType, UNKNOWN, valueAt } from '../plan.mjs';
import { subnetsOf } from './network.mjs';
import { SERVICE_NODES } from './services.mjs';
import { weakerBasis } from '../../common.mjs';

const EVERYWHERE = new Set(['cidr:0.0.0.0/0', 'cidr:::/0']);

/** true / false / null（読めない）の真偽値にする。値が無ければ既定の false */
function flag(resource, path) {
  const value = valueAt(resource, path);
  return value === UNKNOWN ? null : value === true;
}

function anyOf(values) {
  if (values.some((v) => v === true)) return true;
  return values.some((v) => v === null) ? null : false;
}

function allOf(values) {
  if (values.some((v) => v === false)) return false;
  return values.some((v) => v === null) ? null : true;
}

/** EIP が付いていれば外部アドレスあり。指定が無ければサブネットの既定に従う */
function instanceAddress(r, index) {
  if (referencing(index, r.address, 'aws_eip').length || referencing(index, r.address, 'aws_eip_association').length) return true;
  const own = valueAt(r, 'associate_public_ip_address');
  if (own !== UNKNOWN && own != null) return own === true;
  const subnets = subnetsOf(r, index).map((s) => index.get(s));
  return subnets.length ? anyOf(subnets.map((s) => flag(s, 'map_public_ip_on_launch'))) : null;
}

/** internal は書かなければインターネット向き。plan では未確定になる */
function loadBalancerAddress(r) {
  if (r.expressions?.internal === undefined) return true;
  const internal = valueAt(r, 'internal');
  return internal === UNKNOWN ? null : internal !== true;
}

function brokerAddress(r) {
  const access = valueAt(r, 'broker_node_group_info.0.connectivity_info.0.public_access.0.type');
  return access === UNKNOWN ? null : access != null && access !== 'DISABLED';
}

// 外部アドレスの有無の読み方。ここに無く NO_ADDRESS にも無い種類は unknown になる
const PUBLIC_ADDRESS = Object.freeze({
  aws_instance: instanceAddress,
  aws_lb: loadBalancerAddress,
  aws_elb: loadBalancerAddress,
  aws_msk_cluster: brokerAddress,
  aws_ecs_service: (r) => flag(r, 'network_configuration.0.assign_public_ip'),
  aws_db_instance: (r) => flag(r, 'publicly_accessible'),
  aws_redshift_cluster: (r) => flag(r, 'publicly_accessible'),
  aws_redshiftserverless_workgroup: (r) => flag(r, 'publicly_accessible'),
  aws_dms_replication_instance: (r) => flag(r, 'publicly_accessible'),
  aws_timestreaminfluxdb_db_instance: (r) => flag(r, 'publicly_accessible'),
  aws_rds_cluster: (r, index) => anyOf(referencing(index, r.address, 'aws_rds_cluster_instance').map((i) => flag(i, 'publicly_accessible'))),
});

/** EKS の API は、切らない限り公開で、CIDR の指定が無ければ全開放 */
function clusterEndpointOpen(r) {
  const config = r.values.vpc_config?.[0];
  if (config?.endpoint_public_access === false) return false;
  return !config?.public_access_cidrs?.length || config.public_access_cidrs.some((cidr) => EVERYWHERE.has(`cidr:${cidr}`));
}

/** API の既定のエンドポイントは、切らない限り公開 */
const apiEndpointOpen = (r) => r.values.disable_execute_api_endpoint !== true;

/** SFTP などの VPC のエンドポイントは、Elastic IP を付けるとインターネットに向く */
function transferServerOpen(r) {
  return r.values.endpoint_type === 'PUBLIC' || Boolean(r.values.endpoint_details?.[0]?.address_allocation_ids?.length);
}

const domainOutsideVpc = (r) => !r.values.vpc_options?.length;
const alwaysPublic = () => true;
const publiclyAccessible = (r) => r.values.publicly_accessible === true;

// サブネットや SG によらず、設定だけで公開エンドポイントを持つ種類
const PUBLIC_ENDPOINT = Object.freeze({
  aws_opensearch_domain: domainOutsideVpc,
  aws_elasticsearch_domain: domainOutsideVpc,
  aws_eks_cluster: clusterEndpointOpen,
  aws_apigatewayv2_api: apiEndpointOpen,
  aws_api_gateway_rest_api: (r) => apiEndpointOpen(r) && !(r.values.endpoint_configuration?.[0]?.types ?? []).includes('PRIVATE'),
  aws_amplify_app: alwaysPublic,
  aws_appsync_api: alwaysPublic,
  aws_appsync_graphql_api: (r) => r.values.visibility !== 'PRIVATE',
  aws_apprunner_service: (r) => r.values.network_configuration?.[0]?.ingress_configuration?.[0]?.is_publicly_accessible !== false,
  aws_lightsail_database: publiclyAccessible,
  aws_lightsail_distribution: alwaysPublic,
  aws_lightsail_lb: alwaysPublic,
  aws_mq_broker: publiclyAccessible,
  aws_neptunegraph_graph: (r) => r.values.public_connectivity === true,
  aws_transfer_server: transferServerOpen,
  aws_verifiedaccess_endpoint: alwaysPublic,
});

/** 種類の表で入口にした種類のうち、設定からインターネットに向いていると読めるもの */
export const facesInternet = (r, index) => SERVICE_NODES[r.type]?.role === 'entry' && (PUBLIC_ADDRESS[r.type]?.(r, index) ?? PUBLIC_ENDPOINT[r.type]?.(r)) === true;

// VPC の中に置いても外部アドレスを持たない種類
const NO_ADDRESS = new Set([
  'aws_lambda_function',
  'aws_elasticache_cluster',
  'aws_elasticache_replication_group',
  'aws_db_proxy',
  'aws_efs_file_system',
  'aws_nat_gateway',
  'aws_vpc_endpoint',
  'aws_cloudhsm_v2_cluster',
  'aws_dax_cluster',
  'aws_directory_service_directory',
  'aws_docdbelastic_cluster',
  'aws_eks_fargate_profile',
  'aws_elasticache_serverless_cache',
  'aws_fsx_lustre_file_system',
  'aws_fsx_ontap_file_system',
  'aws_fsx_openzfs_file_system',
  'aws_fsx_windows_file_system',
  'aws_memorydb_cluster',
  'aws_msk_serverless_cluster',
  'aws_mskconnect_connector',
  'aws_networkfirewall_firewall',
  'aws_route53_resolver_endpoint',
  'aws_synthetics_canary',
  'aws_vpclattice_resource_gateway',
]);

function endpointAccess(r) {
  if (!PUBLIC_ENDPOINT[r.type](r)) return { state: 'private' };
  return { state: 'public', access: { target: r.address, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text: '公開エンドポイント', address: r.address }] } };
}

function networkAccess(r, index, relations) {
  if (r.type in PUBLIC_ENDPOINT) return endpointAccess(r);
  const subnets = relations.filter((x) => x.type === 'in-subnet' && x.from === r.address);
  if (!subnets.length && !(r.type in PUBLIC_ADDRESS)) return null;
  if (NO_ADDRESS.has(r.type)) return { state: 'private' };
  const tables = subnets.map((s) => relations.filter((x) => x.type === 'route-table' && x.from === s.to));
  const toIgw = tables.flat().flatMap((t) => relations.filter((x) => x.type === 'route' && x.from === t.to && index.get(x.to).type === 'aws_internet_gateway'));
  const route = toIgw.length ? true : subnets.length && tables.every((t) => t.length) ? false : null;
  const sgs = relations.filter((x) => x.type === 'in-firewall' && x.from === r.address);
  const open = relations.filter((x) => x.type === 'firewall-allow' && EVERYWHERE.has(x.from) && sgs.some((sg) => sg.to === x.to));
  const firewall = sgs.length ? open.length > 0 : null;
  const address = PUBLIC_ADDRESS[r.type]?.(r, index) ?? null;
  const reachable = allOf([address, route, firewall]);
  if (reachable === null) return { state: 'unknown' };
  if (!reachable) return { state: 'private' };
  const used = [...open, ...toIgw];
  return {
    state: 'public',
    access: {
      target: r.address,
      via: 'network',
      ports: [...new Map(open.map((x) => [JSON.stringify(x.detail.ports), x.detail.ports])).values()],
      basis: used.map((x) => x.basis).reduce(weakerBasis),
      rule: used.find((x) => x.basis === 'inferred')?.rule,
      evidence: used.flatMap((x) => x.evidence),
    },
  };
}

/** S3 はパブリックアクセスブロックがあれば、ポリシーや ACL が誰にでも許可していても届かない */
function isBlocked(owner, index, attrs) {
  return referencing(index, owner, 'aws_s3_bucket_public_access_block').some((b) => attrs.some((attr) => flag(b, attr)));
}

const POLICY_BLOCKS = ['block_public_policy', 'restrict_public_buckets'];

/** 条件なしで誰にでも許可しているリソースポリシー。同じ対象の文は 1 件にまとめる */
function policyAccess(policies, index) {
  const accesses = policies
    .filter((p) => p.principals.includes('*') && !p.callers.length && !isBlocked(p.owner, index, POLICY_BLOCKS))
    .map((p) => ({ target: p.owner, via: 'policy', ports: [], basis: p.fromSource ? 'inferred' : 'resolved', evidence: p.evidence }));
  return [...new Map(accesses.map((a) => [a.target, a])).values()];
}

/** 値が未確定で、誰に許可したかをソースからも読めないポリシーの持ち主 */
function unreadPolicyOwners(policies, index) {
  return policies.filter((p) => p.unread && !isBlocked(p.owner, index, POLICY_BLOCKS)).map((p) => p.owner);
}

const PUBLIC_ACLS = new Set(['public-read', 'public-read-write']);

/** 誰にでも読める ACL の S3 バケット。ACL は別のリソースにも、バケットの属性にも書ける */
function aclAccess(index) {
  const separate = resourcesOfType(index, 'aws_s3_bucket_acl')
    .filter((a) => PUBLIC_ACLS.has(a.values.acl))
    .flatMap((a) => refsOfType(a.expressions.bucket, index, 'aws_s3_bucket').map((target) => ({ target, address: a.address })));
  const inline = resourcesOfType(index, 'aws_s3_bucket')
    .filter((b) => PUBLIC_ACLS.has(b.values.acl))
    .map((b) => ({ target: b.address, address: b.address }));
  return [...separate, ...inline]
    .filter(({ target }) => !isBlocked(target, index, ['block_public_acls', 'ignore_public_acls']))
    .map(({ target, address }) => ({ target, via: 'acl', ports: [], basis: 'declared', evidence: [{ text: '公開 ACL', address }] }));
}

/** 認証なしの Lambda 関数 URL */
function functionUrlAccess(index) {
  return resourcesOfType(index, 'aws_lambda_function_url')
    .filter((u) => u.values.authorization_type === 'NONE')
    .flatMap((u) =>
      refsOfType(u.expressions.function_name, index, 'aws_lambda_function').map((target) => ({ target, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text: '認証なしの関数 URL', address: u.address }] })),
    );
}

/**
 * @param {Array<object>} nodeResources 図に出すリソース
 * @param {Map<string, object>} index
 * @param {object[]} relations 抽出済みの置き場所・経路・SG の関係
 * @param {Array<object>} policies resourcePolicies() の結果
 * @returns {{ states: Map<string, 'public'|'private'|'unknown'>, accesses: object[] }}
 */
export function exposureOf(nodeResources, index, relations, policies) {
  const network = nodeResources.flatMap((r) => {
    const result = networkAccess(r, index, relations);
    return result ? [[r.address, result]] : [];
  });
  const direct = [...policyAccess(policies, index), ...aclAccess(index), ...functionUrlAccess(index)];
  const public_ = new Set(direct.map((a) => a.target));
  return {
    states: new Map([...network.map(([id, { state }]) => [id, state]), ...unreadPolicyOwners(policies, index).map((id) => [id, 'unknown']), ...[...public_].map((id) => [id, 'public'])]),
    accesses: [...network.flatMap(([, { access }]) => (access ? [access] : [])), ...direct],
  };
}
