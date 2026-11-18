// 中間形（extract/iac/intermediate.mjs）を、リソースのアドレスで引ける形に整える。
//
// plan 時点では識別子や ID は未確定（unknown）なので、リソース同士の関係は planned_values ではなく
// configuration 側の references から辿る。references はモジュールの中では相対的な書き方
// （var.x / module.m.out / local.x）なので、次のように辿って「最終的にどのリソースか」まで解決する。
//   var.x        → 呼び出し元の module ブロックに渡された式
//   module.m.out → 子モジュールの output の式
//   local.x      → .tf の locals ブロック（configuration に中身が無いのでソースから読む）
// count / for_each で増えたリソースは、planned_values のインスタンス（x.private[0] など）を1つずつ扱う。

import { instanceKey, stripIndex } from './address.mjs';
import { IDENTIFIER_ATTRS, MIN_IDENTIFIER_LENGTH, identifierIndex, moduleInstancesOf, valueBlocks, withInstances } from './instances.mjs';
import { annotate, buildScopes, createResolver, eachBlocksFor, eachValuesFor, localEntryRefs } from './scopes.mjs';
import { SENSITIVE, masksOf, redact, splitHidden, walkResources, withHidden } from './sensitive.mjs';
import { anyUnknown } from './values.mjs';

/**
 * @typedef {{ address: string, blockKey: string, modulePath: string, type: string, name: string, mode: string,
 *   providerKey?: string, expressions: object, values: object, unknown: object, shown: { values: object, unknown: object }, stack?: string }} Resource
 *   values と unknown は判定が読む形で、伏せた値は未確定と同じになっている。shown は画面に出す形で、伏せた値は '(sensitive)'
 *   stack は複数のスタックをまとめたときの、属するスタックの名前。conditional は作られるかどうかが読めないリソース
 */

/**
 * @param {object} plan 中間形
 * @param {{ locals?: Record<string, Record<string, string[]>>, dynamics?: Record<string, object>, moduleMapArgs?: object, localMaps?: object,
 *   localMapLiterals?: object, moduleMapLiterals?: object, indexTemplates?: object, indirectIndexes?: object, localLookups?: object, inlineForEach?: object }} [options]
 *   scanStack() で読んだ locals、dynamic ブロックの参照、map のキーごとの参照と文字列、添字のテンプレート、キーで引く local、インラインの for_each
 * @returns {Map<string, Resource>}
 */
export function indexPlan(plan, { locals = {}, dynamics = {}, moduleMapArgs = {}, localMaps = {}, localMapLiterals = {}, moduleMapLiterals = {}, indexTemplates = {}, indirectIndexes = {}, localLookups = {}, inlineForEach = {}, identifierAttrs = [] } = {}) {
  const rootConfig = plan?.configuration?.root_module;
  if (!rootConfig || typeof rootConfig !== 'object') {
    throw new Error('configuration.root_module なし（中間形が必要）');
  }

  const changes = new Map((plan.resource_changes ?? []).map((r) => [r.address, r]));
  const fromValues = [...walkResources(plan.prior_state?.values?.root_module), ...walkResources(plan.planned_values?.root_module)];
  const fromChanges = [...changes.values()].map((c) => ({ ...c, values: c.change?.after ?? {}, sensitive_values: c.change?.after_sensitive }));
  // 同じアドレスは planned_values を優先する（後勝ち）。plan で読めたデータソースは prior_state にだけある
  const instances = new Map([...fromChanges, ...fromValues].filter((r) => r.address && r.type).map((r) => [r.address, r]));

  const masks = masksOf(plan);

  const scopes = buildScopes(rootConfig);
  const blocks = new Map(
    scopes.flatMap((scope) => (scope.config.resources ?? []).map((cfg) => [scope.path ? `${scope.path}.${cfg.address}` : cfg.address, { cfg, scope }])),
  );
  const instancesByBlock = [...instances.keys()].reduce(
    (acc, addr) => acc.set(stripIndex(addr), [...(acc.get(stripIndex(addr)) ?? []), addr]),
    new Map(),
  );
  const resolve = createResolver(scopes, new Set(instancesByBlock.keys()), locals, moduleMapArgs);
  const toInstances = (blockKeys) => blockKeys.flatMap((k) => instancesByBlock.get(k) ?? []);

  /** インスタンスを区別する名前（添字） */
  const labelsOf = (address) => [instanceKey(address)].filter((v) => typeof v === 'string');

  // 式の解決はブロック単位。ただし for_each のインスタンスはキーごとに each.value の指す先が違うので分ける
  const annotatedCache = new Map();
  const identifiersOf = (address) => {
    const values = instances.get(address)?.values ?? {};
    return [...IDENTIFIER_ATTRS, ...identifierAttrs].map((attr) => values[attr]).filter((v) => typeof v === 'string' && v.length >= MIN_IDENTIFIER_LENGTH && v !== SENSITIVE);
  };
  const identified = identifierIndex(instances, identifierAttrs, blocks);
  const annotatedFor = (address, blockKey, key) => {
    // 自分の値で絞るので、結果はインスタンスごとに違う
    const cacheKey = address;
    if (annotatedCache.has(cacheKey)) return annotatedCache.get(cacheKey);
    const block = blocks.get(blockKey);
    if (!block) return null;
    const { cfg, scope } = block;
    const eachBlocks = eachBlocksFor(cfg, scope, key, resolve, locals, moduleMapArgs, localMaps, inlineForEach[blockKey]);
    const expressions = withDynamics(cfg.expressions ?? {}, dynamics[blockKey], instances.get(address)?.values, changes.get(address)?.change?.after_unknown);
    const prefix = scope.path ? `${scope.path}.` : '';
    const keyNamedTargets = new Set();
    const soleTargets = new Set();
    const valueTargets = new Set();
    const unreadExpressions = new Set();
    const each = {
      address,
      stack: instances.get(address)?.stack,
      modulePath: scope.path,
      soleTargets,
      valueTargets,
      unreadExpressions,
      identified,
      prefix,
      moduleInstances: moduleInstancesOf(address),
      key,
      values: eachValuesFor(cfg, scope, key, locals, localMapLiterals, moduleMapLiterals),
      templates: indexTemplates[blockKey] ?? {},
      indirect: indirectIndexes[blockKey] ?? {},
      localLiterals: localMapLiterals[scope.path] ?? {},
      labelsOf,
      identifiersOf,
      keyNamed: keyNamedTargets,
    };
    // 値の照合は属性ごと（ファイアウォールのルールの security_group_id と referenced_security_group_id は別のインスタンスを指す）
    const ownValues = instances.get(address)?.values ?? {};
    const expand = localEntryRefs(localLookups[blockKey], localMaps[scope.path], key);
    const annotated = Object.entries(annotate(expressions, scope, resolve, eachBlocks, expand)).map(([attr, expr]) => [
      attr,
      withInstances(expr, toInstances, { ...each, attr, ownValue: ownValues[attr], ownText: JSON.stringify(ownValues[attr] ?? null), known: !anyUnknown(changes.get(address)?.change?.after_unknown?.[attr]) && ownValues[attr] != null }),
    ]);
    const unknown = changes.get(address)?.change?.after_unknown;
    const written = Object.fromEntries(annotated);
    const result = { scope, expressions: { ...written, ...(locals[scope.path] ? {} : valueBlocks(ownValues, written, each, unknown)) }, keyNamed: keyNamedTargets, soleTargets, valueTargets, unreadExpressions };
    annotatedCache.set(cacheKey, result);
    return result;
  };

  const index = new Map(
    [...instances.values()].map((r) => {
      const blockKey = stripIndex(r.address);
      // for_each / count のインスタンスは、キー・番号ごとに参照の指す先が違うことがあるので分けて解決する
      // （for_each = toset(["a", "b"]) のように参照の無い式は plan JSON に for_each_expression が出ないので、アドレスで見る）
      const block = annotatedFor(r.address, blockKey, instanceKey(r.address));
      const shown = (masks.get(r.address) ?? []).reduce(redact, r.values ?? {});
      const { known, hidden } = splitHidden(shown);
      const unknown = changes.get(r.address)?.change?.after_unknown ?? {};
      return [
        r.address,
        Object.freeze({
          address: r.address,
          blockKey,
          modulePath: block?.scope.path ?? (r.module_address ?? ''),
          type: r.type,
          name: r.name,
          mode: r.mode,
          providerKey: blocks.get(blockKey)?.cfg.provider_config_key,
          expressions: block?.expressions ?? {},
          values: known,
          unknown: withHidden(unknown, hidden),
          shown: { values: shown, unknown },
          keyNamed: block?.keyNamed ?? new Set(),
          soleTargets: block?.soleTargets ?? new Set(),
          valueTargets: block?.valueTargets ?? new Set(),
          unreadExpressions: block?.unreadExpressions ?? new Set(),
          ...(r.stack ? { stack: r.stack } : {}),
          ...(r.conditional ? { conditional: true } : {}),
        }),
      ];
    }),
  );
  return index;
}

/**
 * dynamic ブロックは configuration に中身が出ないので、ソースから読んだ参照を同じ名前のブロックとして足す。
 * 中の属性名までは分からないので { dynamic: { references } } の形で入れる（allRefsOf で拾える）。
 * plan の値が空のブロックは、このインスタンスでは展開されていない。
 */
function withDynamics(expressions, dynamicRefs = {}, values = {}, unknown = {}) {
  const expands = (name) => !(Array.isArray(values[name]) && values[name].length === 0 && !anyUnknown(unknown[name]));
  const extra = Object.entries(dynamicRefs)
    .filter(([name, refs]) => refs.length && expressions[name] === undefined && expands(name))
    .map(([name, refs]) => [name, [{ dynamic: { references: refs } }]]);
  return extra.length ? { ...expressions, ...Object.fromEntries(extra) } : expressions;
}

/** "a.0.b" のようなパスで expressions を辿る（ネストしたブロックは配列になっている） */
export function exprAt(expressions, path) {
  return path.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), expressions);
}

/** 同じスタックのリソースか。名前で相手を探すときは、スタックをまたがない */
export const sameStack = (a, b) => a.stack === b.stack;

/** 参照文字列をリソースアドレスに正規化する（属性やインデックスを落とす）。resolved が無い式のための互換処理 */
export function toAddress(ref) {
  const parts = stripIndex(ref).split('.');
  return parts[0] === 'data' ? parts.slice(0, 3).join('.') : parts.slice(0, 2).join('.');
}

/** 式が参照しているリソースのうち、指定した種類のもの（output が複数のリソースを指すことがあるので種類で絞る） */
export function refsOfType(expr, index, ...types) {
  return refsOf(expr, index).filter((a) => types.includes(index.get(a).type));
}

/**
 * refsOfType に加えて、local が読めないとき、種類がモジュールに 1 つだけ（無ければスタックに 1 つだけ）なら、それを指すと推定する。
 * その属性が必ずその種類を指すと分かっている読み取りだけで使う（種類を試す読み取りで使うと、無関係なリソースに決まる）。
 * 2 つ以上なら決めない。読めなかった参照のまま数える
 */
export function requiredRefOfType(expr, index, ...types) {
  const found = refsOfType(expr, index, ...types);
  return found.length || !expr?.unreadLocal ? found : soleCandidate(expr.unreadLocal, index, types);
}

function soleCandidate(unread, index, types) {
  const { modulePath, stack, soleTargets, unreadExpressions } = unread;
  const inStack = [...index.values()].filter((r) => types.includes(r.type) && r.stack === stack);
  const inModule = inStack.filter((r) => r.modulePath === modulePath);
  const [sole, ...others] = inModule.length ? inModule : inStack;
  if (!sole || others.length) return [];
  soleTargets.add(sole.address);
  unreadExpressions.delete(unread);
  return [sole.address];
}

/** 1つの式が参照している、index に存在するリソースのアドレス一覧 */
export function refsOf(expr, index) {
  if (Array.isArray(expr?.resolved)) return expr.resolved.filter((a) => index.has(a));
  const refs = expr?.references ?? [];
  return [...new Set(refs.map(toAddress))].filter((a) => index.has(a));
}

/** 式の中（ネストしたブロックを含む）にある参照をすべて集める */
export function allRefsOf(expr, index) {
  if (expr == null || typeof expr !== 'object') return [];
  const own = Array.isArray(expr.resolved) || Array.isArray(expr.references) ? refsOf(expr, index) : [];
  const nested = Object.entries(expr)
    .filter(([key]) => !['references', 'constant_value', 'resolved'].includes(key))
    .flatMap(([, value]) => allRefsOf(value, index));
  return [...new Set([...own, ...nested])];
}

/**
 * ブロックの並びを読む。式や値が 1 つにまとまっているとき（未確定、条件式、for の式）は、ブロックに分かれないので空。
 * 未確定の要素（null）も除く。読めないことは after_unknown か式の参照で見る
 */
export const blocksOf = (tree) => (Array.isArray(tree) ? tree.filter((block) => block != null) : []);

export function constOf(expr) {
  return expr?.constant_value;
}

export function resourcesOfType(index, type, mode = 'managed') {
  return [...index.values()].filter((r) => r.type === type && r.mode === mode);
}

/** address を参照している、指定した種類のリソース（バケットに付いている暗号化設定など） */
export function referencing(index, address, type) {
  return resourcesOfType(index, type).filter((r) => allRefsOf(r.expressions, index).includes(address));
}

export const UNKNOWN = Symbol('unknown');

/**
 * 書かれた属性の値が読めず、参照も無いか。別のリソースに付けるルールなら、どのリソースのものか決まらない。
 * 参照があれば、指す先は分かっている（plan の中のリソースの属性）
 */
export const unreadText = (r, attr, index) => r.expressions[attr] !== undefined && anyUnknown(r.unknown?.[attr]) && !allRefsOf(r.expressions[attr], index).length;

/** 画面に出す値と未確定の木。判定には使わない */
export const shownOf = (resource) => resource.shown ?? resource;

/** planned_values から値を取る。apply まで決まらない値と伏せた値は UNKNOWN を返す */
export function valueAt(resource, path) {
  const keys = path.split('.');
  const pick = (obj) => keys.reduce((cur, k) => (cur == null ? undefined : cur[k]), obj);
  if (pick(resource.unknown) === true) return UNKNOWN;
  return pick(resource.values);
}
