// 抽出器: plan JSON（+ .tf のソース）から、依存関係の正本（facts）を作る。
// 正本には「コードに書かれていること」と「そこから決まった手順で解決できること」だけを入れる。
// 図にどう描くか（視点・枠・ラベル）と推定した流れは入れない（derive/ が正本から導出する）。
// 「危ない」という判定も入れない（evaluate/ が正本を評価する）。
//
// facts = {
//   schema: 'infralens.facts/2',
//   meta:      { region, accounts, prefix, generatedFrom, toolVersion, unsupported, unreadModules },  unsupported はプロバイダごとの読めなかった件数、unreadModules は中身を読めなかったモジュール
//   resources: [{ id, type, managed, name, nameHints, node, displayName, values, service, role?, variant?, networkOnly?, offPath?, exposure?, region?, account?, summary?, settings?, attrs?, related?, uses? }],
//   relations: [{ id, type, from, to, basis, detail, evidence }],
//   sources:   { [address]: { file, code } },
//   sourceAliases: { [インスタンスの ID]: sources のキー },
// }
//
// relation.type:
//   in-vpc / in-subnet / in-firewall   置き場所           route-table / route   経路
//   firewall-allow                    SG の受信ルール     runs-as / grant / resource-policy   権限
//   flow                          IaC に書かれた配線  references            コンピュートが参照している
//   internet-access               インターネットから届く（detail.via: network / policy / acl / endpoint）
//   uses-image / uses-task-definition   使うイメージの置き場所 / 使うタスク定義
// resource.exposure（解決できる種類だけ）: public / private / unknown（読めない値があり、決まらない）
// grant.detail.scope: { targets, actions }（all / pattern / listed / unknown）。絞り込まず、すべての権限を記録する
// grant.to: リソースの ID、any:*（すべての対象）、preset:<名前>（定義済みの権限のまとまり）
// relation.basis:
//   declared  コードに直接書かれている（属性の参照など）
//   resolved  決まった手順で解決した（ポリシーの ARN をリソースに突き合わせる、メインルートテーブル など）
//   inferred  値が未確定のため、ソースの文字列などから推定した（rule に推定の規則の名前を入れる）
import { indexPlan, allRefsOf, refsOfType, resourcesOfType, sensitiveStrings, stripIndex } from './plan.mjs';
import { maskLiterals } from './source.mjs';
import { displayName, isNetworkOnly, isNodeResource, isOffPath, isSupportedType, roleOf } from './aws/catalog.mjs';
import { INTERNET_ID, commonPrefix } from '../common.mjs';
import { settingsOf } from './settings.mjs';
import { configOf, maskText } from './config.mjs';
import { policyContext } from './policy.mjs';
import { iamServiceOf } from './arn.mjs';
import { explicitFlows, imageUses, taskDefinitionUses } from './wiring.mjs';
import { subnetsOf, securityGroupsOf, subnetTables, normalizeSgRules, routesOf } from './network.mjs';
import { roleBindings, rolePermissions, resourcePolicies, trustedBy } from './iam.mjs';
import { knownTargets } from './references.mjs';
import { grantDetail, operationsOf } from './aws/grants.mjs';
import { exposureOf } from './aws/exposure.mjs';
import { withAwsLiteralRefs } from './aws/literals.mjs';

export const FACTS_SCHEMA = 'infralens.facts/2';

const MAX_ATTR_LENGTH = 80;
const HIDDEN_ATTRS = new Set(['tags', 'tags_all', 'filename', 'force_destroy']);
// ノードでなくても、置き場所を決めるのに使うので正本に残す種類
const STRUCTURAL_TYPES = new Set(['aws_vpc', 'aws_subnet', 'aws_internet_gateway', 'aws_security_group']);

// 抽出の時点で推定したもの（plan では値が未確定で、ソースの文字列から読んだ）の規則の名前
export const EXTRACT_RULES = Object.freeze({
  policyInSource: 'policy-in-source', // ポリシーの Resource をソースの文字列から読んだ
  targetInSource: 'target-in-source', // 呼び出し先（Scheduler の input、Step Functions の定義）をソースの文字列から読んだ
  keyNameInAddress: 'key-name-in-address', // 値で決まらず、参照先のインスタンスをキー名の一致で絞った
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

/** キー名の一致で絞った参照から作った関係は、書かれた事実ではなく推定として記録する */
export function withKeyNameBasis(relations, index) {
  const viaKeyName = (r) => [r.from, ...r.evidence.map((e) => e.address)].some((a) => index.get(a)?.keyNamed.has(r.to));
  return relations.map((r) => (r.basis !== 'inferred' && viaKeyName(r) ? { ...r, basis: 'inferred', rule: EXTRACT_RULES.keyNameInAddress } : r));
}

// ---------- 置き場所・経路・SG ----------

function placementRelations(index, nodeResources) {
  const vpcOf = (r) => refsOfType(r.expressions.vpc_id, index, 'aws_vpc')[0];
  const located = [...nodeResources, ...['aws_security_group', 'aws_subnet', 'aws_internet_gateway'].flatMap((t) => resourcesOfType(index, t))];
  const inVpc = [...new Map(located.map((r) => [r.address, r])).values()]
    .filter((r) => vpcOf(r))
    .map((r) => relation({ type: 'in-vpc', from: r.address, to: vpcOf(r), evidence: [{ address: r.address }] }));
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
    const sourceSgs = others.length ? others : rule.sourceSgs;
    const common = { type: 'firewall-allow', to: rule.target, evidence: [{ address: rule.address }], key: rule.key };
    return [
      ...sourceSgs.map((sg) => relation({ ...common, from: sg, detail: { rule: rule.key, ports: rule.ports } })),
      ...rule.cidrs.map((cidr) => relation({ ...common, from: `cidr:${cidr}`, detail: { rule: rule.key, ports: rule.ports, cidr } })),
    ];
  });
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
    const callers = rp.callers.length ? rp.callers : rp.principals.filter((pr) => pr !== '*').map((pr) => `principal:${pr}`);
    return callers.map((caller) =>
      relation({
        type: 'resource-policy',
        from: caller,
        to: rp.owner,
        basis: rp.estimated ? 'inferred' : 'resolved',
        rule: rp.estimated ? EXTRACT_RULES.policyInSource : null,
        detail: { actions: rp.actions, principals: rp.principals, ...operationsOf(rp.actions) },
        evidence: rp.evidence,
        key: rp.evidence[0]?.address,
      }),
    );
  });
  return [...assume, ...permissions, ...resourcePolicyRelations];
}

// ---------- データの流れ ----------

/** どの成果物を使って動くか。実行時のリクエストではなく、デプロイの経路の事実 */
function artifactRelations(index) {
  const images = imageUses(index).map(({ user, repo }) => relation({ type: 'uses-image', from: user, to: repo, evidence: [{ text: 'コンテナイメージ', address: user }] }));
  const tasks = taskDefinitionUses(index).map(({ service, td }) => relation({ type: 'uses-task-definition', from: service, to: td, evidence: [{ text: 'タスク定義', address: service }] }));
  return [...images, ...tasks];
}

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
  return { uses: [...new Set(referenced)], related: [...new Set([...referenced, ...referencing.map((r) => r.address)])] };
}

/** 導出で使う値だけを、クラウドによらない名前で残す（名前・CIDR・ゾーン・層のタグ・表示名のタグ） */
function factValues(v) {
  const picked = { name: v.name, cidr: v.cidr_block, zone: v.availability_zone, tier: v.tags?.Tier, label: v.tags?.Name };
  return Object.fromEntries(Object.entries(picked).filter(([, x]) => x !== undefined));
}

/** 主要な設定には環境変数の値も入るので、別のリソースで sensitive になっている文字列を伏せる */
function maskSetting(setting, secrets) {
  const value = maskText(setting.value, secrets);
  return { ...setting, value, ...(setting.items ? { items: setting.items.map((item) => maskText(item, secrets)) } : {}) };
}

/** 名前が重なったときに補う手がかり（インスタンスのキー → モジュール名 → ブロック名） */
function nameHints(r) {
  const key = r.address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  const moduleName = r.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  return [key?.[1] ?? key?.[2], moduleName, r.name].filter(Boolean);
}

/** 種類の中の区別。図の見せ方が変わるもの */
const variantOf = (r) => (r.type === 'aws_lb' ? r.values.load_balancer_type ?? 'application' : undefined);

/** count / for_each のインスタンスは、ブロックのソースを使う */
function sourceAliases(index, sources) {
  return Object.fromEntries([...index.keys()].filter((a) => !sources[a] && sources[stripIndex(a)]).map((a) => [a, stripIndex(a)]));
}

function internetRelations(accesses) {
  return accesses.map((a) => relation({ type: 'internet-access', from: INTERNET_ID, to: a.target, basis: a.basis, rule: a.rule ?? (a.basis === 'inferred' ? EXTRACT_RULES.policyInSource : null), detail: { via: a.via, ports: a.ports }, evidence: a.evidence, key: a.evidence[0]?.address }));
}

function resourceFact(r, { index, ctx, sources, prefix, isNode, plan, exposure, secrets }) {
  const region = resourceRegion(r, plan);
  const account = providerAccount(plan, r.providerKey);
  const role = roleOf(r);
  const variant = variantOf(r);
  const base = {
    id: r.address,
    type: r.type,
    managed: r.mode === 'managed',
    name: r.name,
    nameHints: nameHints(r),
    node: isNode,
    displayName: displayName(r),
    values: factValues(r.values),
    service: iamServiceOf(r.type),
    ...(role ? { role } : {}),
    ...(variant ? { variant } : {}),
    ...(isNetworkOnly(r) ? { networkOnly: true } : {}),
    ...(isOffPath(r) ? { offPath: true } : {}),
    ...(region ? { region } : {}),
    ...(account ? { account } : {}),
  };
  if (!isNode && !(base.managed && role === 'delivery')) return base;
  const extra = r.type === 'aws_iam_role' ? { trustedBy: trustedBy(r, index, ctx) } : {};
  const { summary, settings } = settingsOf(r, { index, sources, prefix, ...extra });
  return { ...base, ...(exposure.has(r.address) ? { exposure: exposure.get(r.address) } : {}), summary, settings: settings.map((s) => maskSetting(s, secrets)), attrs: { ...primitiveAttrs(r.values), ...extra }, ...relatedResources(r.address, index) };
}

/** 読めなかった種類のリソースの、プロバイダごとの件数 */
function unsupportedResources(index) {
  const unread = [...index.values()].filter((r) => r.mode === 'managed' && !isSupportedType(r.type));
  return Object.fromEntries([...Map.groupBy(unread, (r) => r.type.split('_')[0]).entries()].map(([provider, list]) => [provider, list.length]));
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
  const fromVars = (role.references ?? []).filter((r) => r.startsWith('var.')).map((r) => plan.variables?.[r.slice(4)]?.value);
  const arn = [role.constant_value, ...fromVars].find((v) => typeof v === 'string' && ACCOUNT_IN_ARN.test(v));
  return arn ? arn.match(ACCOUNT_IN_ARN)[1] : provider.alias ?? providerKey;
}

const ACCOUNT_IN_ARN = /^arn:aws[\w-]*:iam::(\d{12}):/;

/** アカウント → provider の alias（枠の名前に使う） */
function accountAliases(plan) {
  const keys = Object.keys(plan.configuration?.provider_config ?? {});
  return Object.fromEntries(keys.map((k) => [providerAccount(plan, k), plan.configuration.provider_config[k].alias]).filter(([account, alias]) => account && alias));
}

const REGION_NAME = /^[a-z]{2}-[a-z]+-\d$/;
// どのリージョンにも属さないサービス。呼び出すエンドポイントの都合で us-east-1 の provider を使っていても、そこに「ある」わけではない
const GLOBAL_TYPES = new Set(['aws_iam_role', 'aws_iam_policy', 'aws_cloudfront_distribution', 'aws_route53_zone', 'aws_globalaccelerator_accelerator']);
const isGlobal = (r) => GLOBAL_TYPES.has(r.type) || (r.type === 'aws_wafv2_web_acl' && r.values.scope === 'CLOUDFRONT');

/** リソースごとのリージョン。region 属性（AWS プロバイダ v6 以降）を優先し、無ければ provider から。分からなければ null */
function resourceRegion(r, plan) {
  if (isGlobal(r)) return null;
  return REGION_NAME.test(r.values.region ?? '') ? r.values.region : providerRegion(plan, r.providerKey);
}

/**
 * 主リージョン。既定の provider の region、どちらでもなければ
 * リソースの region 属性（AWS プロバイダ v6 以降）やサブネットの AZ から推定する。
 */
function regionOf(plan, index) {
  const fromProvider = providerRegion(plan, 'aws');
  if (fromProvider) return fromProvider;
  const values = [...index.values()].map((r) => r.values);
  const fromAttr = values.map((v) => v.region).find((r) => typeof r === 'string' && REGION_NAME.test(r));
  const fromAz = values.map((v) => v.availability_zone).find((az) => typeof az === 'string' && /^[a-z]{2}-[a-z]+-\d[a-z]$/.test(az));
  return fromAttr ?? (fromAz ? fromAz.slice(0, -1) : 'リージョン不明');
}

/**
 * @param {object} plan terraform show -json の出力
 * @param {Record<string, object>} [rawSources] scanStack() のコード片（キーはブロックのアドレス）
 * @param {{ locals?: object, dynamics?: object, moduleMapArgs?: object, localMaps?: object, localMapLiterals?: object, moduleMapLiterals?: object, indexTemplates?: object, indirectIndexes?: object, inlineForEach?: object, dynamicGuards?: object }} [scanned] scanStack() の残り（参照を辿るのに使う）
 */
export function extractFacts(plan, rawSources = {}, scanned = {}) {
  const secrets = sensitiveStrings(plan);
  const sources = Object.fromEntries(Object.entries(rawSources).map(([k, s]) => [k, { ...s, code: maskLiterals(s.code, secrets) }]));
  const index = withAwsLiteralRefs(indexPlan(plan, scanned));
  const nodeResources = [...index.values()].filter(isNodeResource);
  const nodeIds = new Set(nodeResources.map((r) => r.address));
  const prefix = commonPrefix(nodeResources.map(displayName));
  const ctx = policyContext(index, sources);

  const written = withKeyNameBasis(
    [
      ...placementRelations(index, nodeResources),
      ...routeRelations(index),
      ...sgRelations(index),
      ...permissionRelations(index, ctx),
      ...dataRelations(index, ctx),
      ...artifactRelations(index),
    ],
    index,
  );
  const { states, accesses } = exposureOf(nodeResources, index, written, resourcePolicies(index, ctx));
  const relations = uniqueIds([...written, ...internetRelations(accesses)]);

  // ノードと、関係の端点・置き場所として出てくるリソース（サブネット、SG、ルートテーブルなど）を正本に残す
  const mentioned = new Set(relations.flatMap((r) => [r.from, r.to]));
  const resources = [...index.values()]
    .filter((r) => nodeIds.has(r.address) || mentioned.has(r.address) || (r.mode === 'managed' && STRUCTURAL_TYPES.has(r.type)))
    .map((r) => resourceFact(r, { index, ctx, sources, prefix, isNode: nodeIds.has(r.address), plan, exposure: states, secrets }));

  return {
    schema: FACTS_SCHEMA,
    meta: { region: regionOf(plan, index), accounts: accountAliases(plan), prefix, generatedFrom: 'terraform show -json', toolVersion: plan.terraform_version, unsupported: unsupportedResources(index), unreadModules: scanned.unreadModules ?? [] },
    resources,
    relations,
    sources,
    sourceAliases: sourceAliases(index, sources),
    // 図にノードが無いリソースも詳細を開けるよう、すべてのリソースの設定を持つ
    configs: Object.fromEntries([...index.values()].map((r) => [r.address, { type: r.type, name: displayName(r), config: configOf(r, secrets), refs: allRefsOf(r.expressions, index) }])),
  };
}
