import { cidrRelation } from '../../../model/cidr.mjs';
import { subnetRanges } from '../../../model/extract/network/subnet-ranges.mjs';
import { samePorts } from '../../../model/extract/network/egress.mjs';
import { refsAtPath, requiredRefOfType, resourcesOfType } from '../../../model/extract/plan/plan.mjs';
import { publicVariable } from '../../../model/extract/secrets/sensitive.mjs';
import { EXTRACT_RULES, relation } from '../../../model/extract/relations/relation.mjs';
import { namedFlows, referenceFlows, tableFlows } from '../../../model/extract/relations/links.mjs';
import { ATTRIBUTE_FLOWS, CONNECTIONS } from './types/services.mjs';
import { displayName, isGenericNode, isGlobalType, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, readsType, roleOf, STRUCTURAL_TYPES } from './types/catalog.mjs';
import { settingsOf } from './types/settings.mjs';
import { policyContext } from './permissions/policy.mjs';
import { iamServiceOf } from './arn.mjs';
import { explicitFlows, imageUses, taskDefinitionUses } from './connections/wiring.mjs';
import { subnetsOf, securityGroupsOf, subnetTables, normalizeSgRules, routesOf, hasSgOutside, hasSubnetOutside, hasUnplacedEgress } from './network/network.mjs';
import { externalTargets, groupsOfIdentity, resourceDenies, roleBindings, unreadIdentities, roleDenies, rolePermissions, resourcePolicies, trustedBy } from './permissions/iam.mjs';
import { withDenies } from './permissions/deny.mjs';
import { knownTargets } from './connections/references.mjs';
import { grantDetail, operationsOf } from './permissions/grants.mjs';
import { exposureOf } from './network/exposure.mjs';
import { prepareAws } from './prepare.mjs';
import { schemaSensitive } from './secrets/sensitive.mjs';
import { ANY_TARGET, CIDR, PRINCIPAL } from '../../../model/schema.mjs';

function placementRelations(index, nodeResources) {
  const vpcOf = (r) => requiredRefOfType(r.expressions.vpc_id, index, 'aws_vpc')[0];
  const located = [...nodeResources, ...['aws_security_group', 'aws_subnet', 'aws_internet_gateway'].flatMap((t) => resourcesOfType(index, t))];
  const inVpc = [...new Map(located.map((r) => [r.address, r])).values()]
    .filter((r) => vpcOf(r))
    .map((r) => relation({ type: 'in-network', from: r.address, to: vpcOf(r), evidence: [{ address: r.address }] }));
  const inSubnet = nodeResources.flatMap((r) => subnetsOf(r, index).map((s) => relation({ type: 'in-subnet', from: r.address, to: s, evidence: [{ address: r.address }] })));
  const hasSg = nodeResources.flatMap((r) => securityGroupsOf(r, index).map((sg) => relation({ type: 'in-firewall', from: r.address, to: sg, evidence: [{ address: r.address }] })));
  return [...inVpc, ...inSubnet, ...hasSg];
}

function routeRelations(index) {
  const tables = [...subnetTables(index).entries()].map(([subnet, { table, via }]) =>
    relation({
      type: 'route-table',
      from: subnet,
      to: table,
      basis: via ? 'declared' : 'resolved',
      detail: { association: via },
      evidence: [{ address: via ?? table }],
    }),
  );
  const routes = resourcesOfType(index, 'aws_route_table').flatMap((rt) =>
    routesOf(rt, index).flatMap((route) =>
      route.targets.map((target) =>
        relation({ type: 'route', from: rt.address, to: target, detail: { cidr: route.cidr, via: route.via }, evidence: [{ address: route.via }], key: route.via }),
      ),
    ),
  );
  return [...tables, ...routes];
}

function withoutConditionalSelf(rule) {
  const others = rule.sourceSgs.filter((sg) => sg !== rule.target);
  if (!others.length) return rule.sourceSgs;
  return rule.self ? [...others, rule.target] : others;
}

function sgRelations(index) {
  return normalizeSgRules(index).flatMap((rule) => {
    const sourceSgs = withoutConditionalSelf(rule);
    const common = { type: 'firewall-allow', to: rule.target, evidence: [{ address: rule.address }], key: rule.key };
    return [
      ...sourceSgs.map((sg) => relation({ ...common, from: sg, detail: { rule: rule.key, ports: rule.ports } })),
      ...rule.cidrs.map((cidr) => relation({ ...common, from: CIDR.of(cidr), detail: { rule: rule.key, ports: rule.ports, cidr } })),
    ];
  });
}

function egressRelations(rules) {
  return rules.flatMap((rule) => {
    const common = { type: 'firewall-egress', from: rule.target, evidence: [{ address: rule.address }], key: rule.key };
    return [
      ...rule.sourceSgs.map((sg) => relation({ ...common, to: sg, detail: { rule: rule.key, ports: rule.ports } })),
      ...rule.cidrs.map((cidr) => relation({ ...common, to: CIDR.of(cidr), detail: { rule: rule.key, ports: rule.ports, cidr } })),
      ...(rule.unread ? [relation({ ...common, to: ANY_TARGET, detail: { rule: rule.key, ports: rule.ports, unread: true } })] : []),
    ];
  });
}

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/eks_cluster.html.markdown
const SG_ADDED_BY_AWS = new Set(['aws_eks_cluster']);

const opensTo = (rule, targetSgs, targetRanges, ports) => !rule.unread && (samePorts(rule.ports, ports) && (rule.cidrs.some((cidr) => cidrRelation(cidr, targetRanges) !== 'apart') || rule.sourceSgs.some((sg) => targetSgs.includes(sg))));

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/security_group.html.markdown
function blockedPaths(index, rules, relations, nodes) {
  if (hasUnplacedEgress(index)) return [];
  const bySg = Map.groupBy(rules, (rule) => rule.target);
  const readable = (sg) => index.get(sg)?.mode === 'managed';
  const placed = relations.filter((r) => r.type === 'in-firewall');
  const members = Map.groupBy(placed, (r) => r.to);
  const sgsOfNode = Map.groupBy(placed, (r) => r.from);
  const sgsOf = (node) => (sgsOfNode.get(node) ?? []).map((r) => r.to);
  const outside = new Set(nodes.filter((r) => hasSgOutside(r, index) || SG_ADDED_BY_AWS.has(r.type)).map((r) => r.address));
  const subnetOutside = new Set(nodes.filter((r) => hasSubnetOutside(r, index)).map((r) => r.address));
  const placedRanges = subnetRanges(relations, (subnet) => [index.get(subnet)?.values.cidr_block ?? []].flat());
  const rangesOf = (node) => (subnetOutside.has(node) ? [] : placedRanges(node));
  const egressOf = (source, target, ports) => {
    const sgs = sgsOf(source);
    const rules = sgs.flatMap((sg) => bySg.get(sg) ?? []);
    if (rules.some((rule) => opensTo(rule, sgsOf(target), rangesOf(target), ports))) return 'open';
    return outside.has(source) || outside.has(target) || !sgs.every(readable) || rules.some((rule) => rule.unread) ? 'unread' : 'blocked';
  };
  return relations
    .filter((r) => r.type === 'firewall-allow' && r.detail.cidr === undefined)
    .flatMap((allow) =>
      (members.get(allow.from) ?? []).flatMap(({ from: source }) =>
        (members.get(allow.to) ?? [])
          .filter(({ from: target }) => target !== source)
          .map(({ from: target }) => ({ target, state: egressOf(source, target, allow.detail.ports) }))
          .filter(({ state }) => state !== 'open')
          .map(({ target, state }) =>
            relation({
              type: 'egress-blocked',
              from: source,
              to: target,
              detail: { ports: allow.detail.ports, ...(state === 'unread' ? { unread: true } : {}) },
              evidence: [...allow.evidence, ...sgsOf(source).flatMap((sg) => (bySg.get(sg) ?? []).map((rule) => ({ address: rule.address })))],
              key: allow.id,
            }),
          ),
      ),
    );
}

function firewallRelations(index, nodes) {
  const egress = normalizeSgRules(index, 'egress');
  const placed = [...placementRelations(index, nodes), ...sgRelations(index)];
  return [...placed, ...egressRelations(egress), ...blockedPaths(index, egress, placed, nodes)];
}

const MASTER_USER_DOMAINS = ['aws_opensearch_domain', 'aws_elasticsearch_domain'];
const MASTER_USER_PATH = ['master_user_options', 'master_user_arn'];
const isIdentity = (address, index) => ['aws_iam_role', 'aws_iam_user'].includes(index.get(address)?.type);

function masterUserGrants(index) {
  return MASTER_USER_DOMAINS.flatMap((type) => resourcesOfType(index, type)).flatMap((domain) =>
    [...new Set(refsAtPath(domain.expressions?.advanced_security_options, MASTER_USER_PATH, index))]
      .filter((address) => isIdentity(address, index))
      .map((from) =>
        relation({
          type: 'grant',
          from,
          to: domain.address,
          detail: { scope: { targets: 'listed', actions: 'listed' }, actions: ['master_user'], services: [] },
          evidence: [{ text: 'マスターユーザー', address: domain.address }],
          key: `${domain.address}>${from}`,
        }),
      ),
  );
}

function permissionRelations(index, ctx) {
  const assume = roleBindings(index).map((b) =>
    relation({ type: 'runs-as', from: b.compute, to: b.role, detail: { as: b.as }, evidence: [{ text: b.as, address: b.evidence }] }),
  );
  const permissions = rolePermissions(index, ctx).map((p) =>
    relation({
      type: 'grant',
      from: p.role,
      to: p.target,
      basis: p.estimated ? 'inferred' : 'resolved',
      rule: p.estimated ? EXTRACT_RULES.policyInSource : null,
      detail: grantDetail(p),
      evidence: p.evidence,
      key: p.evidence[0]?.address,
    }),
  );
  const resourcePolicyRelations = resourcePolicies(index, ctx).flatMap((rp) => {
    const callers = rp.callers.length ? rp.callers : rp.principals.map((pr) => PRINCIPAL.of(pr));
    return callers.map((caller) =>
      relation({
        type: 'resource-policy',
        from: caller,
        to: rp.owner,
        basis: rp.estimated ? 'inferred' : 'resolved',
        rule: rp.estimated ? EXTRACT_RULES.policyInSource : null,
        detail: { actions: rp.actions, principals: rp.principals, ...operationsOf(rp.actions), ...(rp.conditional ? { conditional: true } : {}) },
        evidence: rp.evidence,
        key: rp.evidence[0]?.address,
      }),
    );
  });
  const ownDenies = roleDenies(index, ctx).map((d) => relation({ type: 'deny', from: d.role, to: d.target, detail: d.detail, evidence: d.evidence, key: d.evidence[0]?.address }));
  const onResources = resourceDenies(index, ctx).map((d) => relation({ type: 'deny', from: PRINCIPAL.of('*'), to: d.owner, detail: d.detail, evidence: d.evidence, key: d.evidence[0]?.address }));
  return [...assume, ...withDenies([...permissions, ...masterUserGrants(index)], ownDenies, onResources, groupsOfIdentity(index)), ...resourcePolicyRelations, ...ownDenies, ...onResources];
}

function artifactRelations(index) {
  const images = imageUses(index).map(({ user, repo }) => relation({ type: 'uses-image', from: user, to: repo, evidence: [{ text: 'コンテナイメージ', address: user }] }));
  const tasks = taskDefinitionUses(index).map(({ service, td }) => relation({ type: 'uses-task-definition', from: service, to: td, evidence: [{ text: 'タスク定義', address: service }] }));
  return [...images, ...tasks];
}

const NOT_LINKED = new Set(['network', 'subnet', 'identity']);

function genericRelations(index, nodes, drawn) {
  const isTarget = (address) => isNodeResource(index.get(address)) && !NOT_LINKED.has(roleOf(index.get(address)));
  const pairOf = (r) => [r.from, r.to].sort().join('|');
  const tabled = tableFlows(CONNECTIONS, index, isTarget);
  const wired = [...tabled, ...namedFlows(ATTRIBUTE_FLOWS, nodes, index, isTarget, [...tabled, ...drawn.filter((r) => r.type === 'flow')])];
  const wiredPairs = new Set(wired.map(pairOf));
  return [...wired, ...referenceFlows(nodes.filter(isGenericNode), index, isTarget).filter((r) => !wiredPairs.has(pairOf(r)))];
}

function dataRelations(index, ctx, sources) {
  const flows = explicitFlows(index, sources).map((e) =>
    relation({
      type: 'flow',
      from: e.source,
      to: e.target,
      basis: e.basis,
      rule: e.basis === 'inferred' ? EXTRACT_RULES.targetInSource : null,
      detail: { label: e.label, ...(e.ports ? { ports: e.ports } : {}) },
      evidence: e.evidence,
      key: e.evidence[0]?.address,
    }),
  );
  const references = knownTargets(index, ctx).flatMap((k) =>
    k.targets.map((target) => relation({ type: 'references', from: k.compute, to: target, basis: 'resolved', evidence: [{ address: k.evidence }] })),
  );
  return [...flows, ...references];
}

const variantOf = (r) => (r.type === 'aws_lb' ? r.values.load_balancer_type ?? 'application' : undefined);

function factValues(v) {
  const picked = { name: v.name, cidr: v.cidr_block, zone: v.availability_zone, label: v.tags?.Name };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined));
}

function providerRegion(plan, providerKey) {
  const expr = plan.configuration?.provider_config?.[providerKey]?.expressions?.region;
  if (typeof expr?.constant_value === 'string') return expr.constant_value;
  const varName = (expr?.references ?? []).find((r) => r.startsWith('var.'))?.slice(4);
  const fromVar = varName ? plan.variables?.[varName]?.value : null;
  return typeof fromVar === 'string' ? fromVar : null;
}

function providerAccount(plan, providerKey) {
  const provider = plan.configuration?.provider_config?.[providerKey];
  const role = provider?.expressions?.assume_role?.[0]?.role_arn;
  if (!role) return null;
  const fromVars = (role.references ?? []).filter((r) => r.startsWith('var.')).map((r) => publicVariable(plan, r.slice(4)));
  const arn = [role.constant_value, ...fromVars].find((v) => typeof v === 'string' && ACCOUNT_IN_ARN.test(v));
  return arn ? arn.match(ACCOUNT_IN_ARN)[1] : provider.alias ?? providerKey;
}

const ACCOUNT_IN_ARN = /^arn:aws[\w-]*:iam::(\d{12}):/;

function accountAliases(plan) {
  const keys = Object.keys(plan.configuration?.provider_config ?? {});
  return Object.fromEntries(keys.map((k) => [providerAccount(plan, k), plan.configuration.provider_config[k].alias]).filter(([account, alias]) => account && alias));
}

const REGION_NAME = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
const ZONE_NAME = /^[a-z]{2}(?:-[a-z]+)+-\d+[a-z]$/;
const GLOBAL_TYPES = new Set(['aws_iam_role', 'aws_iam_policy', 'aws_cloudfront_distribution', 'aws_route53_zone', 'aws_globalaccelerator_accelerator']);
const isGlobal = (r) => GLOBAL_TYPES.has(r.type) || isGlobalType(r.type) || (r.type === 'aws_wafv2_web_acl' && r.values.scope === 'CLOUDFRONT');

function resourceRegion(r, plan) {
  if (isGlobal(r)) return null;
  return REGION_NAME.test(r.values.region ?? '') ? r.values.region : providerRegion(plan, r.providerKey);
}

function regionOf(plan, index) {
  const providers = Object.entries(plan.configuration?.provider_config ?? {}).filter(([, p]) => p.name === 'aws' && !p.alias).map(([key]) => key);
  const fromProvider = providerRegion(plan, 'aws') ?? providers.map((key) => providerRegion(plan, key)).find(Boolean);
  if (fromProvider) return fromProvider;
  const values = [...index.values()].map((r) => r.values);
  const fromAttr = values.map((v) => v.region).find((r) => typeof r === 'string' && REGION_NAME.test(r));
  const fromAz = values.map((v) => v.availability_zone).find((az) => typeof az === 'string' && ZONE_NAME.test(az));
  return fromAttr ?? (fromAz ? fromAz.slice(0, -1) : 'リージョン不明');
}

const PLAIN_SSM_TYPES = Object.freeze(['String', 'StringList']);

// https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/r/ssm_parameter.html.markdown
const alwaysMarkedSensitive = (type, values) => (type === 'aws_ssm_parameter' && PLAIN_SSM_TYPES.includes(values.type) ? ['value'] : []);

export const awsCloud = Object.freeze({
  owns: isSupportedType,
  reads: readsType,
  isNode: isNodeResource,
  role: roleOf,
  variant: variantOf,
  networkOnly: isNetworkOnly,
  offPath: isOffPath,
  displayName,
  service: iamServiceOf,
  factValues: (r) => factValues(r.values),
  structural: STRUCTURAL_TYPES,
  region: resourceRegion,
  account: providerAccount,
  primaryRegion: regionOf,
  accountAliases,
  identifierAttrs: ['arn', 'bucket', 'function_name'],
  alwaysMarkedSensitive,
  schemaSensitive,
  prepare: prepareAws,
  context: policyContext,
  relations: ({ index, ctx, sources, nodes }) => {
    const data = dataRelations(index, ctx, sources);
    return [...firewallRelations(index, nodes), ...routeRelations(index), ...permissionRelations(index, ctx), ...data, ...artifactRelations(index), ...genericRelations(index, nodes, data)];
  },
  unreadIdentities: ({ index }) => unreadIdentities(index, roleBindings(index)),
  exposure: ({ index, ctx, nodes, relations }) => exposureOf(nodes, index, relations, resourcePolicies(index, ctx)),
  settings(r, { index, ctx, sources }) {
    if (r.type !== 'aws_iam_role') return settingsOf(r, { index, sources, external: [] });
    const trusted = trustedBy(r, index, ctx);
    return { ...settingsOf(r, { index, sources, external: externalTargets(r, index, ctx), trustedBy: trusted }), trustedBy: trusted };
  },
});
