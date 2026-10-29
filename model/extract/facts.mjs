// 抽出器: plan JSON（+ .tf のソース）から、依存関係の正本（facts）を作る。
// 正本には「コードに書かれていること」と「そこから決まった手順で解決できること」だけを入れる。
// 図にどう描くか（視点・枠・ラベル）、推定した流れ、警告は入れない（derive/ が正本から導出する）。
//
// facts = {
//   schema: 'infralens.facts/1',
//   meta:      { region, prefix, generatedFrom, terraformVersion },
//   resources: [{ id, type, mode, name, modulePath, node, displayName, values, iamService, summary?, settings?, attrs?, related? }],
//   relations: [{ id, type, from, to, basis, detail, evidence }],
//   sources:   { [address]: { file, code } },
// }
//
// relation.type:
//   in-vpc / in-subnet / has-sg   置き場所           route-table / route   経路
//   sg-ingress                    SG の受信ルール     assume / allow / managed-policy / resource-policy   IAM
//   flow                          IaC に書かれた配線  references            コンピュートが参照している
// relation.basis:
//   declared  コードに直接書かれている（属性の参照など）
//   resolved  決まった手順で解決した（ポリシーの ARN をリソースに突き合わせる、メインルートテーブル など）
//   inferred  値が未確定のため、ソースの文字列などから推定した（rule に推定の規則の名前を入れる）
import { indexPlan, allRefsOf, refsOfType, resourcesOfType, sensitiveStrings } from './plan.mjs';
import { maskLiterals } from './source.mjs';
import { displayName, isNodeResource, commonPrefix } from '../catalog.mjs';
import { settingsOf } from './settings.mjs';
import { policyContext } from './policy.mjs';
import { iamServiceOf } from './arn.mjs';
import { explicitFlows } from './wiring.mjs';
import { subnetsOf, securityGroupsOf, subnetTables, normalizeSgRules, routesOf } from './network.mjs';
import { roleBindings, rolePermissions, resourcePolicies, trustedBy } from './iam.mjs';
import { knownTargets } from './references.mjs';

export const FACTS_SCHEMA = 'infralens.facts/1';

const MAX_ATTR_LENGTH = 80;
const HIDDEN_ATTRS = new Set(['tags', 'tags_all', 'filename', 'force_destroy']);
// ノードでなくても、置き場所を決めるのに使うので正本に残す種類
const STRUCTURAL_TYPES = new Set(['aws_vpc', 'aws_subnet', 'aws_internet_gateway', 'aws_security_group']);

// 抽出の時点で推定したもの（plan では値が未確定で、ソースの文字列から読んだ）の規則の名前
export const EXTRACT_RULES = Object.freeze({
  policyInSource: 'policy-in-source', // ポリシーの Resource をソースの文字列から読んだ
  targetInSource: 'target-in-source', // 呼び出し先（Scheduler の input、Step Functions の定義）をソースの文字列から読んだ
});

function relation({ type, from, to, basis = 'declared', rule = null, detail = {}, evidence = [], key = '' }) {
  return { id: `${type}:${from}->${to}${key ? `@${key}` : ''}`, type, from, to, basis, ...(rule ? { rule } : {}), detail, evidence };
}

/** 同じ id が2つ以上できたら（同じルールに同じ CIDR が2回書かれている など）、後ろに番号を付けて区別する */
function uniqueIds(relations) {
  const seen = new Map();
  return relations.map((r) => {
    const n = (seen.get(r.id) ?? 0) + 1;
    seen.set(r.id, n);
    return n === 1 ? r : { ...r, id: `${r.id}~${n}` };
  });
}

// ---------- 置き場所・経路・SG ----------

function placementRelations(index, nodeResources) {
  const vpcOf = (r) => refsOfType(r.expressions.vpc_id, index, 'aws_vpc')[0];
  const located = [...nodeResources, ...['aws_security_group', 'aws_subnet', 'aws_internet_gateway'].flatMap((t) => resourcesOfType(index, t))];
  const inVpc = [...new Map(located.map((r) => [r.address, r])).values()]
    .filter((r) => vpcOf(r))
    .map((r) => relation({ type: 'in-vpc', from: r.address, to: vpcOf(r), evidence: [{ address: r.address }] }));
  const inSubnet = nodeResources.flatMap((r) => subnetsOf(r, index).map((s) => relation({ type: 'in-subnet', from: r.address, to: s, evidence: [{ address: r.address }] })));
  const hasSg = nodeResources.flatMap((r) => securityGroupsOf(r, index).map((sg) => relation({ type: 'has-sg', from: r.address, to: sg, evidence: [{ address: r.address }] })));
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
    const sourceSgs = others.length ? others : rule.sourceSgs;
    const common = { type: 'sg-ingress', to: rule.target, evidence: [{ address: rule.address }], key: rule.key };
    return [
      ...sourceSgs.map((sg) => relation({ ...common, from: sg, detail: { rule: rule.key, ports: rule.ports } })),
      ...rule.cidrs.map((cidr) => relation({ ...common, from: `cidr:${cidr}`, detail: { rule: rule.key, ports: rule.ports, cidr } })),
    ];
  });
}

// ---------- IAM ----------

function iamRelations(index, ctx) {
  const assume = roleBindings(index).map((b) =>
    relation({ type: 'assume', from: b.compute, to: b.role, detail: { as: b.as }, evidence: [{ text: `${b.as}として指定`, address: b.evidence }] }),
  );
  const permissions = rolePermissions(index, ctx).map((p) =>
    relation({
      type: p.target.startsWith('managed:') ? 'managed-policy' : 'allow',
      from: p.role,
      to: p.target,
      basis: p.estimated ? 'inferred' : 'resolved',
      rule: p.estimated ? EXTRACT_RULES.policyInSource : null,
      detail: { actions: p.actions },
      evidence: p.evidence,
      key: p.evidence[0]?.address,
    }),
  );
  const resourcePolicyRelations = resourcePolicies(index, ctx).flatMap((rp) => {
    const callers = rp.callers.length ? rp.callers : rp.principals.filter((pr) => pr !== '*').map((pr) => `principal:${pr}`);
    return callers.map((caller) =>
      relation({
        type: 'resource-policy',
        from: caller,
        to: rp.owner,
        basis: 'resolved',
        detail: { actions: rp.actions, principals: rp.principals },
        evidence: rp.evidence,
        key: rp.evidence[0]?.address,
      }),
    );
  });
  return [...assume, ...permissions, ...resourcePolicyRelations];
}

// ---------- データの流れ ----------

function dataRelations(index, ctx) {
  const flows = explicitFlows(index, ctx.sources).map((e) =>
    relation({
      type: 'flow',
      from: e.source,
      to: e.target,
      basis: e.basis,
      rule: e.basis === 'inferred' ? EXTRACT_RULES.targetInSource : null,
      detail: { label: e.labels.join(', ') },
      evidence: e.evidence,
      key: e.evidence[0]?.address,
    }),
  );
  const references = knownTargets(index, ctx).flatMap((k) =>
    k.targets.map((target) => relation({ type: 'references', from: k.compute, to: target, basis: 'resolved', evidence: [{ address: k.evidence }] })),
  );
  return [...flows, ...references];
}

// ---------- リソース ----------

function primitiveAttrs(values) {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([k, v]) =>
        !HIDDEN_ATTRS.has(k) &&
        ['string', 'number', 'boolean'].includes(typeof v) &&
        String(v).length <= MAX_ATTR_LENGTH &&
        v !== '' &&
        v !== false,
    ),
  );
}

/** ノードではない周辺リソース（SG、タスク定義、ポリシーなど）のうち、このノードと直接参照し合っているもの */
function relatedResources(address, index) {
  const others = [...index.values()].filter((r) => r.address !== address && !isNodeResource(r));
  const referencing = others.filter((r) => allRefsOf(r.expressions, index).includes(address));
  const referenced = allRefsOf(index.get(address).expressions, index).filter((a) => !isNodeResource(index.get(a)));
  return [...new Set([...referenced, ...referencing.map((r) => r.address)])];
}

/** 導出で使う値だけを残す（名前・CIDR・AZ・Tier タグ・LB の種類・NAT として使う EC2 か） */
function factValues(v) {
  const tags = v.tags?.Name !== undefined || v.tags?.Tier !== undefined ? { Name: v.tags.Name, Tier: v.tags.Tier } : undefined;
  const picked = {
    name: v.name,
    cidr_block: v.cidr_block,
    availability_zone: v.availability_zone,
    load_balancer_type: v.load_balancer_type,
    source_dest_check: v.source_dest_check,
    tags,
  };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined));
}

function resourceFact(r, { index, ctx, sources, prefix, isNode }) {
  const base = {
    id: r.address,
    type: r.type,
    mode: r.mode,
    name: r.name,
    modulePath: r.modulePath,
    node: isNode,
    displayName: displayName(r),
    values: factValues(r.values),
    iamService: iamServiceOf(r.type),
  };
  if (!isNode) return base;
  const extra = r.type === 'aws_iam_role' ? { trustedBy: trustedBy(r, index, ctx) } : {};
  const { summary, settings } = settingsOf(r, { index, sources, prefix, ...extra });
  return { ...base, summary, settings, attrs: { ...primitiveAttrs(r.values), ...extra }, related: relatedResources(r.address, index) };
}

/**
 * リージョン。provider の region が定数ならそれ、変数ならその値、どちらでもなければ
 * リソースの region 属性（AWS プロバイダ v6 以降）やサブネットの AZ から推定する。
 */
function regionOf(plan, index) {
  const expr = plan.configuration?.provider_config?.aws?.expressions?.region;
  if (typeof expr?.constant_value === 'string') return expr.constant_value;
  const varName = (expr?.references ?? []).find((r) => r.startsWith('var.'))?.slice(4);
  const fromVar = varName ? plan.variables?.[varName]?.value : null;
  if (typeof fromVar === 'string') return fromVar;
  const values = [...index.values()].map((r) => r.values);
  const fromAttr = values.map((v) => v.region).find((r) => typeof r === 'string' && /^[a-z]{2}-[a-z]+-\d$/.test(r));
  const fromAz = values.map((v) => v.availability_zone).find((az) => typeof az === 'string' && /^[a-z]{2}-[a-z]+-\d[a-z]$/.test(az));
  return fromAttr ?? (fromAz ? fromAz.slice(0, -1) : 'リージョン不明');
}

/**
 * @param {object} plan terraform show -json の出力
 * @param {Record<string, object>} [rawSources] scanStack() のコード片（キーはブロックのアドレス）
 * @param {{ locals?: object, dynamics?: object, moduleMapArgs?: object, localMaps?: object }} [scanned] scanStack() の残り（参照を辿るのに使う）
 */
export function extractFacts(plan, rawSources = {}, { locals = {}, dynamics = {}, moduleMapArgs = {}, localMaps = {} } = {}) {
  const secrets = sensitiveStrings(plan);
  const sources = Object.fromEntries(Object.entries(rawSources).map(([k, s]) => [k, { ...s, code: maskLiterals(s.code, secrets) }]));
  const index = indexPlan(plan, { locals, dynamics, moduleMapArgs, localMaps });
  const nodeResources = [...index.values()].filter(isNodeResource);
  const nodeIds = new Set(nodeResources.map((r) => r.address));
  const prefix = commonPrefix(nodeResources.map(displayName));
  const ctx = policyContext(index, sources);

  const relations = uniqueIds([
    ...placementRelations(index, nodeResources),
    ...routeRelations(index),
    ...sgRelations(index),
    ...iamRelations(index, ctx),
    ...dataRelations(index, ctx),
  ]);

  // ノードと、関係の端点・置き場所として出てくるリソース（サブネット、SG、ルートテーブルなど）を正本に残す
  const mentioned = new Set(relations.flatMap((r) => [r.from, r.to]));
  const resources = [...index.values()]
    .filter((r) => nodeIds.has(r.address) || mentioned.has(r.address) || (r.mode === 'managed' && STRUCTURAL_TYPES.has(r.type)))
    .map((r) => resourceFact(r, { index, ctx, sources, prefix, isNode: nodeIds.has(r.address) }));

  return {
    schema: FACTS_SCHEMA,
    meta: { region: regionOf(plan, index), prefix, generatedFrom: 'terraform show -json', terraformVersion: plan.terraform_version },
    resources,
    relations,
    sources,
  };
}
