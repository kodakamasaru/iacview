import { allRefsOf, exprAt, referencing, refsOf, refsOfType, resourcesOfType, UNKNOWN, valueAt } from '../../../../model/extract/plan/plan.mjs';
import { unreadText, writtenButUnknown } from '../../../../iac/terraform/unknown.mjs';
import { hasSgOutside, hasSubnetOutside, subnetsOf, unreadRouteTables, unreadSgs } from './network.mjs';
import { SERVICE_NODES } from '../types/services.mjs';
import { ATTACHED_POLICIES } from '../permissions/iam.mjs';
import { isEverywhere, weakerBasis } from '../../../../model/schema.mjs';

const pathsTo = (path) => path.split('.').map((_, i, keys) => keys.slice(0, i + 1).join('.'));

const unknownPath = (r, path) => pathsTo(path).find((p) => exprAt(r.unknown, p) === true);

function read(r, path) {
  return unknownPath(r, path) ? UNKNOWN : valueAt(r, path);
}

function readWritten(r, path) {
  const at = unknownPath(r, path);
  if (!at) return valueAt(r, path);
  return writtenButUnknown(r, at) ? UNKNOWN : undefined;
}

const whenRead = (value, test) => (value === UNKNOWN ? null : test(value));

const flag = (resource, path) => whenRead(read(resource, path), (value) => value === true);

function anyOf(values) {
  if (values.some((v) => v === true)) return true;
  return values.some((v) => v === null) ? null : false;
}

function allOf(values) {
  if (values.some((v) => v === false)) return false;
  return values.some((v) => v === null) ? null : true;
}

function instanceAddress(r, index) {
  if (referencing(index, r.address, 'aws_eip').length || referencing(index, r.address, 'aws_eip_association').length) return true;
  const own = readWritten(r, 'associate_public_ip_address');
  if (own === UNKNOWN) return null;
  if (own != null) return own === true;
  const subnets = subnetsOf(r, index).map((s) => index.get(s));
  return subnets.length ? anyOf(subnets.map((s) => flag(s, 'map_public_ip_on_launch'))) : null;
}

function clusterAddress(r, index) {
  const instances = referencing(index, r.address, 'aws_rds_cluster_instance');
  return instances.length ? anyOf(instances.map((i) => flag(i, 'publicly_accessible'))) : null;
}

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/lb.html.markdown
function loadBalancerAddress(r) {
  return whenRead(readWritten(r, 'internal'), (internal) => internal !== true);
}

function brokerAddress(r) {
  return whenRead(readWritten(r, 'broker_node_group_info.0.connectivity_info.0.public_access.0.type'), (access) => access != null && access !== 'DISABLED');
}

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
  aws_rds_cluster: clusterAddress,
});

function publicAccessCidrsOpen(cidrs) {
  const list = cidrs ?? [];
  if (list.some(isEverywhere)) return true;
  if (list.includes(null)) return null;
  const unspecifiedMeansEverywhere = list.length === 0;
  return unspecifiedMeansEverywhere;
}

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/eks_cluster.html.markdown
function clusterEndpointOpen(r) {
  const enabled = whenRead(readWritten(r, 'vpc_config.0.endpoint_public_access'), (v) => v !== false);
  return allOf([enabled, whenRead(readWritten(r, 'vpc_config.0.public_access_cidrs'), publicAccessCidrsOpen)]);
}

function notPrivate(types) {
  const list = types ?? [];
  if (list.includes('PRIVATE')) return false;
  return list.includes(null) ? null : true;
}

const API_MAPPINGS = Object.freeze(['aws_apigatewayv2_api_mapping', 'aws_api_gateway_base_path_mapping']);
const API_DOMAINS = new Set(['aws_apigatewayv2_domain_name', 'aws_api_gateway_domain_name']);
const API_TYPES = Object.freeze(['aws_apigatewayv2_api', 'aws_api_gateway_rest_api']);

const domainOpen = (domain) =>
  allOf([whenRead(readWritten(domain, 'endpoint_configuration.0.types'), notPrivate), whenRead(readWritten(domain, 'domain_name_configuration.0.endpoint_type'), (type) => type !== 'PRIVATE')]);

function mappingOpen(mapping, index) {
  const domains = allRefsOf(mapping.expressions, index).map((a) => index.get(a)).filter((r) => API_DOMAINS.has(r.type));
  return domains.length ? anyOf(domains.map(domainOpen)) : null;
}

const customDomainOpen = (r, index) => anyOf(API_MAPPINGS.flatMap((type) => referencing(index, r.address, type)).map((mapping) => mappingOpen(mapping, index)));

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/apigatewayv2_api.html.markdown
// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/api_gateway_rest_api.html.markdown
const apiOpen = (r, index) => anyOf([whenRead(readWritten(r, 'disable_execute_api_endpoint'), (v) => v !== true), customDomainOpen(r, index)]);

const restApiOpen = (r, index) => allOf([apiOpen(r, index), whenRead(readWritten(r, 'endpoint_configuration.0.types'), notPrivate)]);

function transferServerOpen(r) {
  return anyOf([
    whenRead(readWritten(r, 'endpoint_type'), (type) => type === 'PUBLIC'),
    whenRead(readWritten(r, 'endpoint_details.0.address_allocation_ids'), (ids) => Boolean(ids?.length)),
  ]);
}

const domainOutsideVpc = (r) => whenRead(readWritten(r, 'vpc_options'), (options) => !options?.length);
const alwaysPublic = () => true;
const publiclyAccessible = (r) => flag(r, 'publicly_accessible');

const PUBLIC_ENDPOINT = Object.freeze({
  aws_opensearch_domain: domainOutsideVpc,
  aws_elasticsearch_domain: domainOutsideVpc,
  aws_eks_cluster: clusterEndpointOpen,
  aws_apigatewayv2_api: apiOpen,
  aws_api_gateway_rest_api: restApiOpen,
  aws_amplify_app: alwaysPublic,
  aws_appsync_api: alwaysPublic,
  aws_appsync_graphql_api: (r) => whenRead(readWritten(r, 'visibility'), (v) => v !== 'PRIVATE'),
  aws_apprunner_service: (r) => whenRead(readWritten(r, 'network_configuration.0.ingress_configuration.0.is_publicly_accessible'), (v) => v !== false),
  aws_lightsail_database: publiclyAccessible,
  aws_lightsail_distribution: alwaysPublic,
  aws_lightsail_lb: alwaysPublic,
  aws_mq_broker: publiclyAccessible,
  aws_neptunegraph_graph: (r) => flag(r, 'public_connectivity'),
  aws_transfer_server: transferServerOpen,
  aws_verifiedaccess_endpoint: alwaysPublic,
});

export const facesInternet = (r, index) => SERVICE_NODES[r.type]?.role === 'entry' && (PUBLIC_ADDRESS[r.type]?.(r, index) ?? PUBLIC_ENDPOINT[r.type]?.(r, index)) === true;

export const endpointOpen = (r, index) => PUBLIC_ENDPOINT[r.type](r, index) === true;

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

function endpointAccess(r, index) {
  const open = PUBLIC_ENDPOINT[r.type](r, index);
  if (open === null) return { state: 'unknown' };
  if (!open) return { state: 'private' };
  return { state: 'public', access: { target: r.address, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text: '公開エンドポイント', address: r.address }] } };
}

function networkAccess(r, index, relations, unread) {
  if (r.type in PUBLIC_ENDPOINT) return endpointAccess(r, index);
  const subnets = relations.filter((x) => x.type === 'in-subnet' && x.from === r.address);
  if (!subnets.length && !(r.type in PUBLIC_ADDRESS)) return null;
  if (NO_ADDRESS.has(r.type)) return { state: 'private' };
  const tables = subnets.map((s) => relations.filter((x) => x.type === 'route-table' && x.from === s.to));
  const toIgw = tables.flat().flatMap((t) => relations.filter((x) => x.type === 'route' && x.from === t.to && index.get(x.to).type === 'aws_internet_gateway'));
  const routesRead = subnets.length && tables.every((t) => t.length) && !hasSubnetOutside(r, index) && !tables.flat().some((t) => unread.tables.has(t.to));
  const route = toIgw.length ? true : routesRead ? false : null;
  const sgs = relations.filter((x) => x.type === 'in-firewall' && x.from === r.address);
  const open = relations.filter((x) => x.type === 'firewall-allow' && isEverywhere(x.detail.cidr) && sgs.some((sg) => sg.to === x.to));
  const firewallRead = sgs.length && !hasSgOutside(r, index) && !sgs.some((sg) => unread.sgs.has(sg.to));
  const firewall = open.length ? true : firewallRead ? false : null;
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

function notBlocked(owner, index, attrs) {
  const blocked = anyOf(referencing(index, owner, 'aws_s3_bucket_public_access_block').flatMap((b) => attrs.map((attr) => flag(b, attr))));
  return blocked === null ? null : !blocked;
}

const POLICY_BLOCKS = ['block_public_policy', 'restrict_public_buckets'];

function policyOpen(p, index) {
  const granted = p.principals.includes('*') && !p.callers.length ? true : p.principalsUnread ? null : false;
  return allOf([granted, notBlocked(p.owner, index, POLICY_BLOCKS)]);
}

function policyAccess(policies, index) {
  const accesses = policies
    .filter((p) => policyOpen(p, index) === true)
    .map((p) => ({ target: p.owner, via: 'policy', ports: [], basis: p.fromSource ? 'inferred' : 'resolved', evidence: p.evidence }));
  return [...new Map(accesses.map((a) => [a.target, a])).values()];
}

const PUBLIC_ACLS = new Set(['public-read', 'public-read-write', 'authenticated-read']);
// https://github.com/awsdocs/amazon-s3-developer-guide/blob/master/doc_source/acl-overview.md
const PUBLIC_GRANTEES = new Set(['AllUsers', 'AuthenticatedUsers'].map((group) => `http://acs.amazonaws.com/groups/global/${group}`));

function grantsOpen(r, path, uri) {
  const grants = readWritten(r, path);
  if (grants === UNKNOWN) return null;
  return anyOf((grants ?? []).map((_, i) => whenRead(read(r, `${path}.${i}.${uri}`), (group) => PUBLIC_GRANTEES.has(group))));
}

function aclGrants(index) {
  const separate = resourcesOfType(index, 'aws_s3_bucket_acl').flatMap((a) => refsOfType(a.expressions.bucket, index, 'aws_s3_bucket').map((target) => ({ target, source: a })));
  const inline = resourcesOfType(index, 'aws_s3_bucket').map((b) => ({ target: b.address, source: b }));
  return [...separate, ...inline].map(({ target, source }) => ({
    target,
    address: source.address,
    open: allOf([
      anyOf([whenRead(readWritten(source, 'acl'), (acl) => PUBLIC_ACLS.has(acl)), grantsOpen(source, 'access_control_policy.0.grant', 'grantee.0.uri'), grantsOpen(source, 'grant', 'uri')]),
      notBlocked(target, index, ['block_public_acls', 'ignore_public_acls']),
    ]),
  }));
}

function aclAccess(grants) {
  return grants.filter((g) => g.open === true).map(({ target, address }) => ({ target, via: 'acl', ports: [], basis: 'declared', evidence: [{ text: '公開 ACL', address }] }));
}

function functionUrlGrants(index) {
  return resourcesOfType(index, 'aws_lambda_function_url').flatMap((u) => {
    const open = whenRead(readWritten(u, 'authorization_type'), (auth) => auth === 'NONE');
    return refsOfType(u.expressions.function_name, index, 'aws_lambda_function').map((target) => ({ target, address: u.address, open }));
  });
}

function functionUrlAccess(grants) {
  return grants.filter((g) => g.open === true).map(({ target, address }) => ({ target, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text: '認証なしの関数 URL', address }] }));
}

const ATTACHED_RULES = Object.freeze([
  ...ATTACHED_POLICIES,
  ['aws_s3_bucket_acl', 'bucket', 'aws_s3_bucket'],
  ['aws_lambda_function_url', 'function_name', 'aws_lambda_function'],
  ['aws_lambda_permission', 'function_name', 'aws_lambda_function'],
  ['aws_apigatewayv2_api_mapping', 'api_id', 'aws_apigatewayv2_api'],
  ['aws_apigatewayv2_api_mapping', 'api_id', 'aws_api_gateway_rest_api'],
  ['aws_api_gateway_base_path_mapping', 'api_id', 'aws_api_gateway_rest_api'],
]);

function mappingOwnerLost(mapping, index) {
  const expr = mapping.expressions.api_id;
  if (!API_MAPPINGS.includes(mapping.type)) return false;
  return Boolean(expr?.references?.length || expr?.resolved?.length) && !refsOf(expr, index).some((a) => API_TYPES.includes(index.get(a).type));
}

const OWN_NAMES = Object.freeze(['name', 'bucket', 'function_name']);

const nameUnread = (r) => OWN_NAMES.some((attr) => writtenButUnknown(r, attr));

function ownerlessTargets(index) {
  return ATTACHED_RULES.flatMap(([type, attr, owner]) => {
    const rules = resourcesOfType(index, type);
    const owners = resourcesOfType(index, owner);
    if (rules.some((rule) => unreadText(rule, attr, index) || mappingOwnerLost(rule, index))) return owners.map((r) => r.address);
    return rules.some((rule) => typeof rule.values[attr] === 'string' && !refsOfType(rule.expressions[attr], index, owner).length) ? owners.filter(nameUnread).map((r) => r.address) : [];
  });
}

export function exposureOf(nodeResources, index, relations, policies) {
  const unread = { sgs: unreadSgs(index), tables: unreadRouteTables(index) };
  const network = nodeResources.flatMap((r) => {
    const result = networkAccess(r, index, relations, unread);
    return result ? [[r.address, result]] : [];
  });
  const acls = aclGrants(index);
  const urls = functionUrlGrants(index);
  const direct = [...policyAccess(policies, index), ...aclAccess(acls), ...functionUrlAccess(urls)];
  const public_ = new Set([...direct.map((a) => a.target), ...network.filter(([, { state }]) => state === 'public').map(([id]) => id)]);
  const undecided = [...policies.filter((p) => policyOpen(p, index) === null).map((p) => p.owner), ...[...acls, ...urls].filter((g) => g.open === null).map((g) => g.target), ...ownerlessTargets(index)];
  return {
    states: new Map([...network.map(([id, { state }]) => [id, state]), ...undecided.map((id) => [id, 'unknown']), ...[...public_].map((id) => [id, 'public'])]),
    accesses: [...network.flatMap(([, { access }]) => (access ? [access] : [])), ...direct],
  };
}
