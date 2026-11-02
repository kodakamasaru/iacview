// 抽出器: plan JSON（+ .tf のソース）から、依存関係の正本（facts）を作る。
// 正本には「コードに書かれていること」と「そこから決まった手順で解決できること」だけを入れる。
// 図にどう描くか（視点・枠・ラベル）と推定した流れは入れない（derive/ が正本から導出する）。
// 「危ない」という判定も入れない（evaluate/ が正本を評価する）。
//
// facts = {
//   schema: 'infralens.facts/2',
//   meta:      { region, accounts, prefix, generatedFrom, toolVersion, unsupported, unreadModules, unreadReferences },  unreadReferences は値が未確定で locals も読めず、参照先が分からなかった式の数  unsupported は読めなかった種類ごとの件数、unreadModules は中身を読めなかったモジュール
//   resources: [{ id, type, managed, name, nameHints, node, displayName, values, service, role?, variant?, networkOnly?, offPath?, exposure?, region?, account?, summary?, settings?, attrs?, related?, uses? }],
//   relations: [{ id, type, from, to, basis, detail, evidence }],
//   sources:   { [address]: { file, code } },
//   sourceAliases: { [インスタンスの ID]: sources のキー },
// }
//
// relation.type:
//   in-network / in-subnet / in-firewall   置き場所           route-table / route   経路
//   firewall-egress / egress-blocked  送信ルール、受信は許可で送信で届かない組
//   firewall-allow                    ファイアウォールの受信ルール     runs-as / grant / resource-policy   権限
//   flow                          IaC に書かれた配線  references            コンピュートが参照している
//   internet-access               インターネットから届く（detail.via: network / policy / acl / endpoint）
//   uses-image / uses-task-definition   使うイメージの置き場所 / 使うタスク定義
// クラウドの解釈は clouds.mjs から選ぶ。ここはどのクラウドでも同じ組み立てだけを持つ。
// resource.exposure（解決できる種類だけ）: public / private / unknown（読めない値があり、決まらない）
// grant.detail.scope: { targets, actions }（all / pattern / listed / unknown）。絞り込まず、すべての権限を記録する
// grant.to: リソースの ID、any:*（すべての対象）、preset:<名前>（定義済みの権限のまとまり）、external:<値>（書かれた対象のうち、入力のどのリソースにも合わないもの。図の線にしない）
// relation.basis:
//   declared  コードに直接書かれている（属性の参照など）
//   resolved  決まった手順で解決した（ポリシーの識別子をリソースに突き合わせる、メインルートテーブル など）
//   inferred  値が未確定のため、ソースの文字列などから推定した（rule に推定の規則の名前を入れる）
import { indexPlan, allRefsOf, sensitiveExpressions, sensitiveStrings, shownOf, stripIndex } from './plan.mjs';
import { CLOUDS, NO_CLOUD, cloudOf, displayNameOf, isNodeResource } from './clouds.mjs';
import { INTERNET_ID, commonPrefix } from '../common.mjs';
import { configOf, maskByName, maskLiterals } from './config.mjs';
import { maskFacts } from './mask.mjs';
import { EXTRACT_RULES, internetRelations } from './relation.mjs';
import { maskExpressions } from './terraform/source.mjs';

export { EXTRACT_RULES };
export const FACTS_SCHEMA = 'infralens.facts/2';

const MAX_ATTR_LENGTH = 80;
const HIDDEN_ATTRS = new Set(['tags', 'tags_all', 'filename', 'force_destroy']);

/** 同じ id が2つ以上できたら（同じルールに同じ CIDR が2回書かれている など）、後ろに番号を付けて区別する */
function uniqueIds(relations) {
  const taken = new Set();
  return relations.map((r) => {
    let id = r.id;
    for (let n = 2; taken.has(id); n += 1) id = `${r.id}~${n}`;
    taken.add(id);
    return id === r.id ? r : { ...r, id };
  });
}

/** キー名の一致で絞った参照から作った関係は、書かれた事実ではなく推定として記録する */
export function withKeyNameBasis(relations, index) {
  const sourcesOf = (r) => [r.from, ...r.evidence.map((e) => e.address)].map((a) => index.get(a)).filter(Boolean);
  const guessed = (r, field) => sourcesOf(r).some((source) => source[field]?.has(r.to) || source[field]?.has(r.from));
  const ruleOf = (r) => {
    if (guessed(r, 'keyNamed')) return EXTRACT_RULES.keyNameInAddress;
    if (guessed(r, 'soleTargets')) return EXTRACT_RULES.soleCandidate;
    return guessed(r, 'valueTargets') ? EXTRACT_RULES.valueInAttribute : null;
  };
  return relations.map((r) => (r.basis !== 'inferred' && ruleOf(r) ? { ...r, basis: 'inferred', rule: ruleOf(r) } : r));
}

/** 読めなかった参照の数。refsOfType で候補が決まると減る */
const unreadCount = (r) => r.unreadExpressions?.size ?? 0;

/** 作られるかどうかが読めないリソースに由来する関係は、推定として記録する */
function withConditionBasis(relations, index) {
  const conditional = (r) => [r.from, r.to, ...r.evidence.map((e) => e.address)].some((a) => index.get(a)?.conditional);
  return relations.map((r) => (r.basis !== 'inferred' && conditional(r) ? { ...r, basis: 'inferred', rule: EXTRACT_RULES.conditionUnread } : r));
}

function primitiveAttrs(values) {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([k, v]) =>
        !HIDDEN_ATTRS.has(k) &&
        ['string', 'number', 'boolean'].includes(typeof v) &&
        String(v).length <= MAX_ATTR_LENGTH &&
        v !== '' &&
        v !== false,
    ).map(([k, v]) => [k, maskByName(k, v)]),
  );
}

/** ノードではない周辺リソース（ファイアウォール、タスク定義、ポリシーなど）がどのリソースを参照しているか。参照先 → 周辺リソース */
function peripheralReferences(index) {
  const peripheral = [...index.values()].filter((r) => !isNodeResource(r));
  return Map.groupBy(peripheral.flatMap((r) => allRefsOf(r.expressions, index).map((target) => ({ target, address: r.address }))), (ref) => ref.target);
}

/** 周辺リソースのうち、このノードと直接参照し合っているもの */
function relatedResources(address, index, peripheral) {
  const referencing = (peripheral.get(address) ?? []).map((ref) => ref.address).filter((a) => a !== address);
  const referenced = allRefsOf(index.get(address).expressions, index).filter((a) => !isNodeResource(index.get(a)));
  return { uses: [...new Set(referenced)], related: [...new Set([...referenced, ...referencing])] };
}

/** 名前が重なったときに補う手がかり（インスタンスのキー → モジュール名 → ブロック名） */
function nameHints(r) {
  const key = r.address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  const moduleName = r.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  return [key?.[1] ?? key?.[2], moduleName, r.name].filter(Boolean);
}

/** count / for_each のインスタンスは、ブロックのソースを使う */
function sourceAliases(index, sources) {
  return Object.fromEntries([...index.keys()].filter((a) => !sources[a] && sources[stripIndex(a)]).map((a) => [a, stripIndex(a)]));
}

const withoutEmptyItems = (setting) => (setting.items ? { ...setting, items: setting.items.filter((item) => item != null) } : setting);

function resourceFact(r, { index, ctxs, sources, prefix, isNode, plan, exposure, regions, peripheral }) {
  const cloud = cloudOf(r.type);
  const region = cloud.region(r, plan);
  const account = cloud.account(plan, r.providerKey, r);
  const role = cloud.role(r);
  const variant = cloud.variant(r);
  const base = {
    id: r.address,
    type: r.type,
    managed: r.mode === 'managed',
    name: r.name,
    nameHints: nameHints(r),
    node: isNode,
    displayName: cloud.displayName(r),
    values: cloud.factValues(r),
    service: cloud.service(r.type),
    ...(role ? { role } : {}),
    ...(variant ? { variant } : {}),
    ...(cloud.networkOnly(r) ? { networkOnly: true } : {}),
    ...(cloud.offPath(r) ? { offPath: true } : {}),
    ...(region ? { region } : {}),
    ...(!region && regions.of.has(cloud) && regions.of.get(cloud) !== regions.main ? { primaryRegion: regions.of.get(cloud) } : {}),
    ...(account ? { account } : {}),
  };
  if (!isNode && !(base.managed && role === 'delivery')) return base;
  // 設定の一覧は画面に出す値なので、伏せた値は (sensitive) のまま読む
  const { summary, settings, attrs = {} } = cloud.settings({ ...r, ...shownOf(r) }, { index, ctx: ctxs.get(cloud), sources, prefix });
  return { ...base, ...(exposure.has(r.address) ? { exposure: exposure.get(r.address) } : {}), summary, settings: settings.map(withoutEmptyItems), attrs: { ...primitiveAttrs(shownOf(r).values), ...attrs }, ...relatedResources(r.address, index, peripheral) };
}

/** 読めなかった種類のリソースの、種類ごとの件数 */
function unsupportedResources(index) {
  const unread = [...index.values()].filter((r) => r.mode === 'managed' && !cloudOf(r.type).reads(r.type));
  return Object.fromEntries([...Map.groupBy(unread, (r) => r.type).entries()].map(([type, list]) => [type, list.length]));
}

/** ノードが最も多いクラウド。無ければ先頭のクラウド */
function mainCloud(nodeResources) {
  const placed = nodeResources.filter((r) => !cloudOf(r.type).detached);
  const counts = Map.groupBy(placed.length ? placed : nodeResources, (r) => cloudOf(r.type));
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? CLOUDS[0];
}

/** 主リージョン。main は図全体のもので、of はクラウドごと。リージョンの読めないリソースは、自分のクラウドのものに入る */
function primaryRegions(nodeResources, plan, index) {
  const clouds = [...new Set(nodeResources.map((r) => cloudOf(r.type)))];
  return { main: mainCloud(nodeResources).primaryRegion(plan, index), of: new Map(clouds.map((cloud) => [cloud, cloud.primaryRegion(plan, index)])) };
}

/**
 * @param {object} plan 中間形（iac/intermediate.mjs の形）
 * @param {Record<string, object>} [rawSources] コード片（キーはブロックのアドレス）
 * @param {{ locals?: object, dynamics?: object, moduleMapArgs?: object, localMaps?: object, localMapLiterals?: object, moduleMapLiterals?: object, indexTemplates?: object, indirectIndexes?: object, inlineForEach?: object, dynamicGuards?: object }} [scanned] scanStack() の残り（参照を辿るのに使う）
 */
export function extractFacts(plan, rawSources = {}, scanned = {}) {
  const secrets = sensitiveStrings(plan);
  // 関係の読み取りは伏せる前のコードを読む（sensitive の値が "*" のとき、別のリソースの "*" まで読めなくならないように）。
  // sources は画面に出るので、sensitive の文字列と式を丸ごと伏せる
  const hidden = sensitiveExpressions(plan, scanned.locals);
  const sources = Object.fromEntries(Object.entries(rawSources).map(([k, s]) => [k, { ...s, code: maskExpressions(maskLiterals(s.code, secrets), hidden.get(k) ?? []) }]));
  const index = CLOUDS.reduce((acc, cloud) => cloud.prepare(acc), indexPlan(plan, { ...scanned, identifierAttrs: CLOUDS.flatMap((cloud) => cloud.identifierAttrs ?? []) }));
  const nodeResources = [...index.values()].filter(isNodeResource);
  const nodeIds = new Set(nodeResources.map((r) => r.address));
  const prefix = commonPrefix(nodeResources.map(displayNameOf));
  const ctxs = new Map(CLOUDS.map((cloud) => [cloud, cloud.context(index, rawSources, secrets)]));
  const nodesOf = (cloud) => nodeResources.filter((r) => cloud.owns(r.type));

  const written = withKeyNameBasis(
    CLOUDS.flatMap((cloud) => cloud.relations({ index, ctx: ctxs.get(cloud), sources: rawSources, nodes: nodesOf(cloud) })),
    index,
  );
  const exposures = CLOUDS.map((cloud) => cloud.exposure({ index, ctx: ctxs.get(cloud), nodes: nodesOf(cloud), relations: written }));
  const states = new Map(exposures.flatMap((e) => [...e.states]));
  const relations = uniqueIds(withConditionBasis([...written, ...internetRelations(exposures.flatMap((e) => e.accesses), INTERNET_ID)], index));

  // ノードと、関係の端点・置き場所として出てくるリソース（サブネット、ファイアウォール、ルートテーブルなど）を正本に残す
  const mentioned = new Set(relations.flatMap((r) => [r.from, r.to]));
  const regions = primaryRegions(nodeResources, plan, index);
  const peripheral = peripheralReferences(index);
  const resources = [...index.values()]
    .filter((r) => nodeIds.has(r.address) || mentioned.has(r.address) || (r.mode === 'managed' && cloudOf(r.type).structural.has(r.type)))
    .map((r) => resourceFact(r, { index, ctxs, sources, prefix, isNode: nodeIds.has(r.address), plan, exposure: states, regions, peripheral }));

  const facts = maskFacts({
    schema: FACTS_SCHEMA,
    meta: {
      region: regions.main,
      accounts: Object.assign({}, ...CLOUDS.map((cloud) => cloud.accountAliases(plan))),
      prefix,
      generatedFrom: plan.generated_from ?? null,
      toolVersion: plan.terraform_version,
      unsupported: unsupportedResources(index),
      unreadModules: scanned.unreadModules ?? [],
      unreadReferences: [...index.values()].reduce((n, r) => n + unreadCount(r), 0),
    },
    resources,
    relations,
    sources,
    sourceAliases: sourceAliases(index, sources),
    // 図にノードが無いリソースも詳細を開けるよう、すべてのリソースの設定を持つ
    configs: Object.fromEntries([...index.values()].map((r) => [r.address, { type: r.type, name: displayNameOf(r), config: configOf(r, secrets), refs: allRefsOf(r.expressions, index) }])),
  }, secrets, new Set([...index.keys()].flatMap((address) => [address, stripIndex(address)])));
  // 関係の id に入る値を伏せると、別の関係と同じ id になることがある
  return { ...facts, relations: uniqueIds(facts.relations) };
}
