// 抽出（AWS）: 中間形を AWS の実体として解釈し、正本の関係を作る。
import { cidrRelation } from '../../cidr.mjs';
import { subnetRanges } from '../subnet-ranges.mjs';
import { samePorts } from '../egress.mjs';
import { requiredRefOfType, resourcesOfType } from '../plan.mjs';
import { publicVariable } from '../sensitive.mjs';
import { EXTRACT_RULES, relation } from '../relation.mjs';
import { referenceFlows, tableFlows } from '../links.mjs';
import { CONNECTIONS } from './services.mjs';
import { displayName, isGenericNode, isGlobalType, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, readsType, roleOf, STRUCTURAL_TYPES } from './catalog.mjs';
import { settingsOf } from './settings.mjs';
import { policyContext } from './policy.mjs';
import { iamServiceOf } from './arn.mjs';
import { explicitFlows, imageUses, taskDefinitionUses } from './wiring.mjs';
import { subnetsOf, securityGroupsOf, subnetTables, normalizeSgRules, routesOf, hasSgOutside, hasSubnetOutside, hasUnplacedEgress } from './network.mjs';
import { externalTargets, groupsOfIdentity, resourceDenies, roleBindings, roleDenies, rolePermissions, resourcePolicies, trustedBy } from './iam.mjs';
import { withDenies } from './deny.mjs';
import { knownTargets } from './references.mjs';
import { grantDetail, operationsOf } from './grants.mjs';
import { exposureOf } from './exposure.mjs';
import { prepareAws } from './prepare.mjs';
import { ANY_TARGET, CIDR, PRINCIPAL } from '../../schema.mjs';

// ---------- 置き場所・経路・SG ----------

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
      // 関連付けが無いサブネットは VPC のメインルートテーブルを使う（書かれてはいないが決まる）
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

/**
 * SG の受信ルール。1つのルールが複数の SG・CIDR を許可していることがあるので、detail.rule でルールをたどれるようにする。
 * モジュールでは「"self" なら自分の SG、そうでなければ指定の SG」と書かれ、参照先に自分も出てくるので、
 * 自分以外の候補があるときは自分を除く（コードの書き方の解釈なので抽出側で行う）
 */
function sgRelations(index) {
  return normalizeSgRules(index).flatMap((rule) => {
    const others = rule.sourceSgs.filter((sg) => sg !== rule.target);
    const sourceSgs = others.length ? [...others, ...(rule.self ? [rule.target] : [])] : rule.sourceSgs;
    const common = { type: 'firewall-allow', to: rule.target, evidence: [{ address: rule.address }], key: rule.key };
    return [
      ...sourceSgs.map((sg) => relation({ ...common, from: sg, detail: { rule: rule.key, ports: rule.ports } })),
      ...rule.cidrs.map((cidr) => relation({ ...common, from: CIDR.of(cidr), detail: { rule: rule.key, ports: rule.ports, cidr } })),
    ];
  });
}

/** SG の送信ルール。読めないルールは行き先の分からない関係として残す */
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

// 書いていない SG が AWS によって足される種類（EKS のクラスタ SG）
const IMPLICIT_SG = new Set(['aws_eks_cluster']);

/** 送信ルールが相手に届く道を開けているか。CIDR は相手のサブネットと重ならないと分かるときだけ外す */
const opensTo = (rule, targetSgs, targetRanges, ports) => rule.unread || (samePorts(rule.ports, ports) && (rule.cidrs.some((cidr) => cidrRelation(cidr, targetRanges) !== 'apart') || rule.sourceSgs.some((sg) => targetSgs.includes(sg))));

/**
 * 受信は許可されているのに、送信ルールで届かない組。SG は付いているものの和で効くので、送信元と宛先のすべての SG を見る。
 * 言い切れるのは、送信元のすべての SG のルールを読めているときだけ。
 * plan の SG はルールが無ければ閉じている。既定の全許可は、作るときに取り除かれる。
 * AWS が自動で SG を足す種類は、付いている SG を読み切れない
 */
function blockedPaths(index, rules, relations, nodes) {
  if (hasUnplacedEgress(index)) return [];
  const bySg = Map.groupBy(rules, (rule) => rule.target);
  const readable = (sg) => index.get(sg)?.mode === 'managed';
  const placed = relations.filter((r) => r.type === 'in-firewall');
  const members = Map.groupBy(placed, (r) => r.to);
  const sgsOfNode = Map.groupBy(placed, (r) => r.from);
  const sgsOf = (node) => (sgsOfNode.get(node) ?? []).map((r) => r.to);
  const outside = new Set(nodes.filter((r) => hasSgOutside(r, index) || IMPLICIT_SG.has(r.type)).map((r) => r.address));
  const subnetOutside = new Set(nodes.filter((r) => hasSubnetOutside(r, index)).map((r) => r.address));
  const placedRanges = subnetRanges(relations, (subnet) => [index.get(subnet)?.values.cidr_block ?? []].flat());
  const rangesOf = (node) => (subnetOutside.has(node) ? [] : placedRanges(node));
  const blocked = (source, target, ports) => {
    const sgs = sgsOf(source);
    return !outside.has(source) && !outside.has(target) && sgs.every(readable) && !sgs.flatMap((sg) => bySg.get(sg) ?? []).some((rule) => opensTo(rule, sgsOf(target), rangesOf(target), ports));
  };
  return relations
    .filter((r) => r.type === 'firewall-allow' && r.detail.cidr === undefined)
    .flatMap((allow) =>
      (members.get(allow.from) ?? []).flatMap(({ from: source }) =>
        (members.get(allow.to) ?? [])
          .filter(({ from: target }) => target !== source && blocked(source, target, allow.detail.ports))
          .map(({ from: target }) => relation({ type: 'egress-blocked', from: source, to: target, detail: { ports: allow.detail.ports }, evidence: [...allow.evidence, ...sgsOf(source).flatMap((sg) => (bySg.get(sg) ?? []).map((rule) => ({ address: rule.address })))], key: allow.id })),
      ),
    );
}

/** 置き場所、受信、送信と、それらから決まる届かない組 */
function firewallRelations(index, nodes) {
  const egress = normalizeSgRules(index, 'egress');
  const placed = [...placementRelations(index, nodes), ...sgRelations(index)];
  return [...placed, ...egressRelations(egress), ...blockedPaths(index, egress, placed, nodes)];
}

// ---------- IAM ----------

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
  return [...assume, ...withDenies(permissions, ownDenies, onResources, groupsOfIdentity(index)), ...resourcePolicyRelations, ...ownDenies, ...onResources];
}

// ---------- データの流れ ----------

/** どの成果物を使って動くか。実行時のリクエストではなく、デプロイの経路の事実 */
function artifactRelations(index) {
  const images = imageUses(index).map(({ user, repo }) => relation({ type: 'uses-image', from: user, to: repo, evidence: [{ text: 'コンテナイメージ', address: user }] }));
  const tasks = taskDefinitionUses(index).map(({ service, td }) => relation({ type: 'uses-task-definition', from: service, to: td, evidence: [{ text: 'タスク定義', address: service }] }));
  return [...images, ...tasks];
}

// 線にしない相手。置き場所と権限は別の関係で表す
const NOT_LINKED = new Set(['network', 'subnet', 'identity']);

/** 読み方を個別に持たない種類の線。表に書いた配線と、書かれた参照。向きの分かる配線がある組には参照の線を引かない */
function genericRelations(index, nodes) {
  const isTarget = (address) => isNodeResource(index.get(address)) && !NOT_LINKED.has(roleOf(index.get(address)));
  const pairOf = (r) => [r.from, r.to].sort().join('|');
  const wired = tableFlows(CONNECTIONS, index, isTarget);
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

/** 種類の中の区別。図の見せ方が変わるもの */
const variantOf = (r) => (r.type === 'aws_lb' ? r.values.load_balancer_type ?? 'application' : undefined);

/** 導出で使う値だけを、クラウドによらない名前で残す（名前・CIDR・ゾーン・表示名のタグ） */
function factValues(v) {
  const picked = { name: v.name, cidr: v.cidr_block, zone: v.availability_zone, label: v.tags?.Name };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined));
}

/** provider の region。定数ならそれ、変数ならその値 */
function providerRegion(plan, providerKey) {
  const expr = plan.configuration?.provider_config?.[providerKey]?.expressions?.region;
  if (typeof expr?.constant_value === 'string') return expr.constant_value;
  const varName = (expr?.references ?? []).find((r) => r.startsWith('var.'))?.slice(4);
  const fromVar = varName ? plan.variables?.[varName]?.value : null;
  return typeof fromVar === 'string' ? fromVar : null;
}

/**
 * provider が操作するアカウント。assume_role の ARN（定数か変数の値）から ID を読む。
 * assume_role はあるが値が読めなければ alias で区別する。assume_role が無ければ null（既定のアカウント）
 */
function providerAccount(plan, providerKey) {
  const provider = plan.configuration?.provider_config?.[providerKey];
  const role = provider?.expressions?.assume_role?.[0]?.role_arn;
  if (!role) return null;
  const fromVars = (role.references ?? []).filter((r) => r.startsWith('var.')).map((r) => publicVariable(plan, r.slice(4)));
  const arn = [role.constant_value, ...fromVars].find((v) => typeof v === 'string' && ACCOUNT_IN_ARN.test(v));
  return arn ? arn.match(ACCOUNT_IN_ARN)[1] : provider.alias ?? providerKey;
}

const ACCOUNT_IN_ARN = /^arn:aws[\w-]*:iam::(\d{12}):/;

/** アカウント → provider の alias（枠の名前に使う） */
function accountAliases(plan) {
  const keys = Object.keys(plan.configuration?.provider_config ?? {});
  return Object.fromEntries(keys.map((k) => [providerAccount(plan, k), plan.configuration.provider_config[k].alias]).filter(([account, alias]) => account && alias));
}

// us-east-1、us-gov-west-1 など
const REGION_NAME = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
const ZONE_NAME = /^[a-z]{2}(?:-[a-z]+)+-\d+[a-z]$/;
// どのリージョンにも属さないサービス。呼び出すエンドポイントの都合で us-east-1 の provider を使っていても、そこに「ある」わけではない
const GLOBAL_TYPES = new Set(['aws_iam_role', 'aws_iam_policy', 'aws_cloudfront_distribution', 'aws_route53_zone', 'aws_globalaccelerator_accelerator']);
const isGlobal = (r) => GLOBAL_TYPES.has(r.type) || isGlobalType(r.type) || (r.type === 'aws_wafv2_web_acl' && r.values.scope === 'CLOUDFRONT');

/** リソースごとのリージョン。region 属性（AWS プロバイダ v6 以降）を優先し、無ければ provider から。分からなければ null */
function resourceRegion(r, plan) {
  if (isGlobal(r)) return null;
  return REGION_NAME.test(r.values.region ?? '') ? r.values.region : providerRegion(plan, r.providerKey);
}

/**
 * 主リージョン。既定の provider の region、どちらでもなければ
 * リソースの region 属性（AWS プロバイダ v6 以降）やサブネットの AZ から推定する。
 * スタックをまとめた plan では、既定の provider はスタックごとのキーにある
 */
function regionOf(plan, index) {
  const providers = Object.entries(plan.configuration?.provider_config ?? {}).filter(([, p]) => p.name === 'aws' && !p.alias).map(([key]) => key);
  const fromProvider = providerRegion(plan, 'aws') ?? providers.map((key) => providerRegion(plan, key)).find(Boolean);
  if (fromProvider) return fromProvider;
  const values = [...index.values()].map((r) => r.values);
  const fromAttr = values.map((v) => v.region).find((r) => typeof r === 'string' && REGION_NAME.test(r));
  const fromAz = values.map((v) => v.availability_zone).find((az) => typeof az === 'string' && ZONE_NAME.test(az));
  return fromAttr ?? (fromAz ? fromAz.slice(0, -1) : 'リージョン不明');
}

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
  // 実体を指す値が入る属性。id、name、url のほかに、値の照合で使う
  identifierAttrs: ['arn', 'bucket', 'function_name'],
  prepare: prepareAws,
  context: policyContext,
  relations: ({ index, ctx, sources, nodes }) => [
    ...firewallRelations(index, nodes),
    ...routeRelations(index),
    ...permissionRelations(index, ctx),
    ...dataRelations(index, ctx, sources),
    ...artifactRelations(index),
    ...genericRelations(index, nodes),
  ],
  exposure: ({ index, ctx, nodes, relations }) => exposureOf(nodes, index, relations, resourcePolicies(index, ctx)),
  settings(r, { index, ctx, sources }) {
    if (r.type !== 'aws_iam_role') return settingsOf(r, { index, sources, external: [] });
    const trusted = trustedBy(r, index, ctx);
    return { ...settingsOf(r, { index, sources, external: externalTargets(r, index, ctx), trustedBy: trusted }), trustedBy: trusted };
  },
});
