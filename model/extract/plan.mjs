// 中間形（extract/iac/intermediate.mjs）を、リソースのアドレスで引ける形に整える。
//
// plan 時点では識別子や ID は未確定（unknown）なので、リソース同士の関係は planned_values ではなく
// configuration 側の references から辿る。references はモジュールの中では相対的な書き方
// （var.x / module.m.out / local.x）なので、次のように辿って「最終的にどのリソースか」まで解決する。
//   var.x        → 呼び出し元の module ブロックに渡された式
//   module.m.out → 子モジュールの output の式
//   local.x      → .tf の locals ブロック（configuration に中身が無いのでソースから読む）
// count / for_each で増えたリソースは、planned_values のインスタンス（x.private[0] など）を1つずつ扱う。

import { NON_RESOURCE_ROOTS } from './terraform/syntax.mjs';

/**
 * @typedef {{ address: string, blockKey: string, modulePath: string, type: string, name: string, mode: string,
 *   providerKey?: string, expressions: object, values: object, unknown: object, shown: { values: object, unknown: object }, stack?: string }} Resource
 *   values と unknown は判定が読む形で、伏せた値は未確定と同じになっている。shown は画面に出す形で、伏せた値は '(sensitive)'
 *   stack は複数のスタックをまとめたときの、属するスタックの名前。conditional は作られるかどうかが読めないリソース
 */

/** 伏せた値の印。入口はマスクの代わりに、値としてこの文字列を書いてもよい */
export const SENSITIVE = '(sensitive)';


/** インスタンスのアドレスから、count / for_each のキーを落としたブロックのアドレス */
export function stripIndex(address) {
  return address.replace(/\[[^\]]*\]/g, '');
}

function parsedJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 値の木の中の文字列をすべて集める。文字列が JSON なら中の値も */
function stringsIn(value) {
  if (typeof value === 'string') {
    const parsed = parsedJson(value);
    return [value, ...(parsed != null && typeof parsed === 'object' ? stringsIn(parsed) : [])];
  }
  return value != null && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [];
}

function sensitiveLeaves(values, mask) {
  if (mask === true) return stringsIn(values);
  if (mask == null || typeof mask !== 'object' || values == null || typeof values !== 'object') return [];
  return Object.keys(mask).flatMap((k) => sensitiveLeaves(values[k], mask[k]));
}

/** マスクの中の、true の位置のパス */
function maskPaths(mask, path = []) {
  if (mask === true) return [path];
  if (mask == null || typeof mask !== 'object') return [];
  return Object.entries(mask).flatMap(([k, v]) => maskPaths(v, [...path, Array.isArray(mask) ? Number(k) : k]));
}

function walkResources(mod) {
  return mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(walkResources)] : [];
}

const JSONENCODE_ESCAPES = Object.freeze({ '&': '\\u0026', '<': '\\u003c', '>': '\\u003e' });

/** 値がほかの場所に現れるときの形。JSON の文字列の中ではエスケープされ（jsonencode は & < > も）、複数行の値はソースで字下げされる */
function writtenForms(secret) {
  const json = JSON.stringify(secret).slice(1, -1);
  return [secret, json, json.replace(/[&<>]/g, (c) => JSONENCODE_ESCAPES[c]), ...secret.split('\n').map((line) => line.trim())];
}

const isSensitiveVar = (plan, name) => plan.configuration?.root_module?.variables?.[name]?.sensitive === true;

/** root の変数の値。sensitive なら読まない（値の一部を取り出すと、全体を伏せても残るため） */
export function publicVariable(plan, name) {
  return isSensitiveVar(plan, name) ? undefined : plan.variables?.[name]?.value;
}

/** リソースの外にある sensitive の文字列（変数と output）。スタックをまとめると plan から消えるので、まとめる前にも読む */
export function sensitiveInputs(plan) {
  const variables = Object.keys(plan.variables ?? {}).filter((name) => isSensitiveVar(plan, name)).flatMap((name) => stringsIn(plan.variables[name].value));
  const outputs = [plan.prior_state?.values, plan.planned_values].flatMap((state) => Object.values(state?.outputs ?? {})).filter((o) => o.sensitive).flatMap((o) => stringsIn(o.value));
  const changes = Object.values(plan.output_changes ?? {}).flatMap((c) => [...sensitiveLeaves(c.before, c.before_sensitive), ...sensitiveLeaves(c.after, c.after_sensitive)]);
  return [...variables, ...outputs, ...changes, ...stringsIn(plan.sensitive_strings ?? [])];
}

/**
 * plan で sensitive になっている文字列（別の属性やコード片に書かれていたら伏せるため）。
 * 短い値が長い値の一部のとき、先に伏せると長い値の残りが出るので、長い順に並べる
 */
export function sensitiveStrings(plan) {
  const masks = masksOf(plan);
  const fromValues = [plan.prior_state?.values, plan.planned_values]
    .flatMap((state) => walkResources(state?.root_module))
    .flatMap((r) => (masks.get(r.address) ?? []).flatMap((mask) => sensitiveLeaves(r.values, mask)));
  const fromChanges = (plan.resource_changes ?? []).flatMap((c) =>
    (masks.get(c.address) ?? []).flatMap((mask) => [...sensitiveLeaves(c.change?.before, mask), ...sensitiveLeaves(c.change?.after, mask)]),
  );
  const written = [...fromValues, ...fromChanges, ...sensitiveInputs(plan)].flatMap(writtenForms);
  return [...new Set(written)].filter(Boolean).sort((a, b) => b.length - a.length);
}

/** sensitive_values / after_sensitive で true になっている値を伏せる。null は値が無いと分かっているので伏せない */
function redact(values, mask) {
  if (mask === true) return values == null ? values : SENSITIVE;
  if (mask == null || mask === false || values == null || typeof values !== 'object') return values;
  if (Array.isArray(values)) return values.map((v, i) => redact(v, Array.isArray(mask) ? mask[i] : undefined));
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, redact(v, mask[k])]));
}

/**
 * 伏せた値を取り除き、after_unknown と同じ形の木（hidden）に分ける。
 * 値が読めないことは未確定と同じなので、判定は 1 つの読み方で済む
 */
function splitHidden(value) {
  if (value === SENSITIVE) return { hidden: true };
  if (value == null || typeof value !== 'object') return { known: value };
  if (Array.isArray(value)) {
    const parts = value.map(splitHidden);
    return { known: parts.map((p) => p.known ?? null), ...(parts.some((p) => p.hidden) ? { hidden: parts.map((p) => p.hidden ?? false) } : {}) };
  }
  const parts = Object.entries(value).map(([k, v]) => [k, splitHidden(v)]);
  const hidden = parts.filter(([, p]) => p.hidden);
  return { known: Object.fromEntries(parts.filter(([, p]) => 'known' in p).map(([k, p]) => [k, p.known])), ...(hidden.length ? { hidden: Object.fromEntries(hidden.map(([k, p]) => [k, p.hidden])) } : {}) };
}

/** after_unknown に hidden を重ねる */
function withHidden(unknown, hidden) {
  if (!hidden) return unknown;
  if (unknown === true || hidden === true) return true;
  if (Array.isArray(hidden)) return hidden.map((h, i) => withHidden(unknown?.[i], h) ?? false);
  return { ...unknown, ...Object.fromEntries(Object.entries(hidden).map(([k, h]) => [k, withHidden(unknown?.[k], h)])) };
}

function* walkModule(module) {
  if (!module) return;
  yield* module.resources ?? [];
  for (const child of module.child_modules ?? []) yield* walkModule(child);
}

/**
 * アドレスごとの sensitive のマスクをすべて集める。
 * 適用済みのリソースを更新する plan では、planned_values の sensitive_values に無い属性が
 * after_sensitive や prior_state にだけ true になっていることがあるので、1 つだけを見ると値が漏れる
 */
function masksOf(plan) {
  const masks = new Map();
  const add = (address, mask) => {
    if (mask) masks.set(address, [...(masks.get(address) ?? []), mask]);
  };
  [plan.prior_state?.values, plan.planned_values].forEach((state) => {
    walkResources(state?.root_module).forEach((r) => add(r.address, r.sensitive_values));
  });
  (plan.resource_changes ?? []).forEach((c) => {
    add(c.address, c.change?.before_sensitive);
    add(c.address, c.change?.after_sensitive);
  });
  return masks;
}

/**
 * コード片の中で伏せる式。リソースは plan のマスクの位置。module の呼び出しは sensitive な変数の引数と、
 * 中で sensitive の属性に流れる引数。for_each の中の値が流れていれば、for_each の式も伏せる
 * @param {object} plan
 * @param {Record<string, Record<string, string[]>>} [locals] モジュールのアドレスごとの、locals の参照
 * @returns {Map<string, Array<Array<string|number>>>} ブロックのアドレス → 値のパス
 */
export function sensitiveExpressions(plan, locals = {}) {
  const found = new Map();
  const add = (block, paths) => found.set(block, [...(found.get(block) ?? []), ...paths]);
  const passedVars = (scope, block, expr) => {
    const refs = referencesIn(expr);
    if (refs.some((r) => r.startsWith('each.value'))) add(block, [['for_each']]);
    return [...new Set(varNamesOf(refs, scope, locals))];
  };
  /** スコープの変数を受け取る引数を伏せ、引数の式が使う呼び出し元の変数へさかのぼる */
  const markVars = (scope, names) => {
    if (!scope.call) return;
    add(scope.path, names.map((name) => [name]));
    names.forEach((name) => markVars(scope.parent, passedVars(scope.parent, scope.path, scope.call.expressions?.[name])));
  };
  masksOf(plan).forEach((masks, address) => add(stripIndex(address), masks.flatMap((mask) => maskPaths(mask))));
  const rootConfig = plan?.configuration?.root_module;
  if (!rootConfig) return found;
  buildScopes(rootConfig).forEach((scope) => {
    markVars(scope, Object.entries(scope.config.variables ?? {}).filter(([, v]) => v.sensitive).map(([name]) => name));
    (scope.config.resources ?? []).forEach((cfg) => {
      const block = scope.path ? `${scope.path}.${cfg.address}` : cfg.address;
      const attrs = [...new Set((found.get(block) ?? []).map((path) => path[0]))];
      attrs.forEach((attr) => markVars(scope, passedVars(scope, block, cfg.expressions?.[attr])));
    });
  });
  return found;
}

/** 式の中の references をすべて集める（ネストしたブロックを含む） */
function referencesIn(expr) {
  if (expr == null || typeof expr !== 'object') return [];
  const own = Array.isArray(expr.references) ? expr.references : [];
  const nested = Object.entries(expr)
    .filter(([k]) => k !== 'references' && k !== 'constant_value')
    .flatMap(([, v]) => referencesIn(v));
  return [...own, ...nested];
}

/** ["module.net.subnets", "module.net"] のように、より詳しい参照があるときは粗い方を捨てる */
function specificRefs(refs) {
  const unique = [...new Set(refs)];
  return unique.filter((r) => !unique.some((o) => o !== r && (o.startsWith(`${r}.`) || o.startsWith(`${r}[`))));
}

function buildScopes(rootConfig) {
  const scopes = [];
  const visit = (config, path, parent, call) => {
    const scope = { path, config, parent, call, children: new Map() };
    scopes.push(scope);
    Object.entries(config.module_calls ?? {}).forEach(([name, mc]) => {
      const child = visit(mc.module ?? {}, path ? `${path}.module.${name}` : `module.${name}`, scope, mc);
      scope.children.set(name, child);
    });
    return scope;
  };
  visit(rootConfig, '', null, null);
  return scopes;
}

// locals の中身は plan に入らない。ソースが無いときに解決の結果に混ざる印で、var や module を通っても呼び出し元まで届く
const UNREAD_LOCAL = 'local:unread';

function createResolver(scopes, blockKeys, locals, moduleMapArgs = {}) {
  const memo = new Map();

  function resolveRef(ref, scope, seen) {
    const memoKey = `${scope.path}|${ref}`;
    if (memo.has(memoKey)) return memo.get(memoKey);
    if (seen.has(memoKey)) return [];
    const nextSeen = new Set(seen).add(memoKey);
    const t = stripIndex(ref).split('.');
    const prefix = scope.path ? `${scope.path}.` : '';
    const viaRefs = (refs, inScope) => specificRefs(refs).flatMap((r) => resolveRef(r, inScope, nextSeen));

    let result = [];
    if (t[0] === 'var') {
      // var.x.key は、呼び出し元で x = { key = ... } と書かれていれば、そのキーの参照だけを使う
      // （plan JSON ではオブジェクトの参照がキーごとに分かれず、全部まとめて並ぶため）
      const keyed = t[2] ? moduleMapArgs[scope.path]?.[t[1]]?.[t[2]] : undefined;
      result = scope.call ? viaRefs(keyed ?? referencesIn(scope.call.expressions?.[t[1]]), scope.parent) : [];
    } else if (t[0] === 'local') {
      const body = locals[scope.path]?.[t[1]];
      result = body ? viaRefs(body, scope) : [UNREAD_LOCAL];
    } else if (t[0] === 'module') {
      const child = scope.children.get(t[1]);
      const outputs = child?.config.outputs ?? {};
      const names = t[2] ? [t[2]] : Object.keys(outputs);
      result = child ? names.flatMap((n) => viaRefs(referencesIn(outputs[n]?.expression), child)) : [];
    } else if (t[0] === 'data' && t.length >= 3) {
      result = [`${prefix}data.${t[1]}.${t[2]}`].filter((k) => blockKeys.has(k));
    } else if (!NON_RESOURCE_ROOTS.has(t[0]) && t.length >= 2) {
      result = [`${prefix}${t[0]}.${t[1]}`].filter((k) => blockKeys.has(k));
    }
    const unique = [...new Set(result)];
    memo.set(memoKey, unique);
    return unique;
  }

  return (refs, scope) => [...new Set(specificRefs(refs).flatMap((r) => resolveRef(r, scope, new Set())))];
}

/**
 * 式の木をたどり、references がある所に resolved（解決済みのブロックのアドレス）を付ける。
 * for_each で作るリソースの each.value / each.key は、for_each に渡した式の参照を引き継ぐ
 * （モジュールのファイアウォールの規則などは for_each = var.rules と each.value.xxx で書かれていることが多い）。
 * expand は、参照をキーで絞った形に置き換える（localEntryRefs）。
 */
function annotate(expr, scope, resolve, eachBlocks = [], expand = (refs) => refs) {
  if (Array.isArray(expr)) return expr.map((e) => annotate(e, scope, resolve, eachBlocks, expand));
  if (expr == null || typeof expr !== 'object') return expr;
  const entries = Object.entries(expr).map(([k, v]) => [k, k === 'references' || k === 'constant_value' ? v : annotate(v, scope, resolve, eachBlocks, expand)]);
  if (!Array.isArray(expr.references)) return Object.fromEntries(entries);
  const usesEach = expr.references.some((r) => r.startsWith('each.'));
  const resolvedRefs = expand(expr.references);
  const own = resolve(resolvedRefs, scope);
  return { ...Object.fromEntries(entries), resolvedBlocks: usesEach ? [...new Set([...own, ...eachBlocks])] : own, resolvedRefs };
}

/**
 * local.m[each.key] / local.m["a"] を、map のそのキーのエントリに書かれた参照に置き換える。
 * エントリが読めない local は、map 全体の参照のまま
 */
function localEntryRefs(lookups = {}, maps = {}, key = null) {
  return (refs) =>
    refs.flatMap((ref) => {
      const name = stripIndex(ref).split('.')[1];
      if (!ref.startsWith('local.') || !Object.hasOwn(lookups, name)) return [ref];
      const entries = lookups[name].map((k) => maps[name]?.[k === 'each.key' ? key : k]);
      return entries.every(Boolean) ? entries.flat() : [ref];
    });
}

/** for_each の式から、たどり着く var の名前（local を経由していれば locals の中も見る） */
function varNamesOf(refs, scope, locals, seen = new Set()) {
  return refs.flatMap((r) => {
    const [root, name] = stripIndex(r).split('.');
    if (root === 'var') return [name];
    if (root !== 'local' || seen.has(name)) return [];
    return varNamesOf(locals[scope.path]?.[name] ?? [], scope, locals, new Set(seen).add(name));
  });
}

/** インスタンスのアドレスの末尾のキー（x.y["db"] → "db"） */
function instanceKey(address) {
  const m = address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  return m ? (m[1] ?? m[2]) : null;
}

/**
 * each.value が指すリソース。モジュールに「キーごとの設定を並べた map」が渡されていて、
 * そのキーの分の参照が分かれば、それだけを使う（分からなければ for_each の式全体の参照）。
 */
function eachBlocksFor(cfg, scope, key, resolve, locals, moduleMapArgs, localMaps, inlineEntries = {}) {
  const forEachRefs = referencesIn(cfg.for_each_expression);
  if (forEachRefs.length === 0) return [];
  // for_each = { key = 参照 }: 自分のキーに書かれた参照だけ
  if (key != null && inlineEntries[key]) return resolve(inlineEntries[key], scope);
  // for_each = local.map: locals の map のうち、自分のキーのエントリの参照だけ
  const maps = localMaps[scope.path] ?? {};
  const localEntryRefs = key == null ? [] : forEachRefs.filter((r) => r.startsWith('local.')).flatMap((r) => maps[r.split('.')[1]]?.[key] ?? []);
  if (localEntryRefs.length) return resolve(localEntryRefs, scope);
  const args = moduleMapArgs[scope.path] ?? {};
  const entryRefs = key == null ? [] : [...new Set(varNamesOf(forEachRefs, scope, locals))].flatMap((v) => args[v]?.[key] ?? []);
  return entryRefs.length && scope.parent ? resolve(entryRefs, scope.parent) : resolve(forEachRefs, scope);
}

/** each.value として取りうる値。キーと、for_each に渡した map のそのキーのエントリに書かれた文字列 */
function eachValuesFor(cfg, scope, key, locals, localMapLiterals, moduleMapLiterals) {
  if (key == null) return [];
  const forEachRefs = referencesIn(cfg.for_each_expression);
  const fromLocals = forEachRefs.filter((r) => r.startsWith('local.')).flatMap((r) => localMapLiterals[scope.path]?.[r.split('.')[1]]?.[key] ?? []);
  const fromVars = [...new Set(varNamesOf(forEachRefs, scope, locals))].flatMap((v) => moduleMapLiterals[scope.path]?.[v]?.[key] ?? []);
  return [key, ...fromLocals, ...fromVars];
}

/**
 * @param {object} plan 中間形
 * @param {{ locals?: Record<string, Record<string, string[]>>, dynamics?: Record<string, object>, moduleMapArgs?: object, localMaps?: object,
 *   localMapLiterals?: object, moduleMapLiterals?: object, indexTemplates?: object, indirectIndexes?: object, localLookups?: object, inlineForEach?: object, dynamicGuards?: object }} [options]
 *   scanStack() で読んだ locals、dynamic ブロックの参照、map のキーごとの参照と文字列、添字のテンプレート、キーで引く local、インラインの for_each、dynamic の展開条件
 * @returns {Map<string, Resource>}
 */
export function indexPlan(plan, { locals = {}, dynamics = {}, moduleMapArgs = {}, localMaps = {}, localMapLiterals = {}, moduleMapLiterals = {}, indexTemplates = {}, indirectIndexes = {}, localLookups = {}, inlineForEach = {}, dynamicGuards = {}, identifierAttrs = [] } = {}) {
  const rootConfig = plan?.configuration?.root_module;
  if (!rootConfig || typeof rootConfig !== 'object') {
    throw new Error('configuration.root_module なし（中間形が必要）');
  }

  const changes = new Map((plan.resource_changes ?? []).map((r) => [r.address, r]));
  const fromValues = [...walkModule(plan.prior_state?.values?.root_module), ...walkModule(plan.planned_values?.root_module)];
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

  /** インスタンスを区別する名前（添字とタグの値） */
  const labelsOf = (address) => [instanceKey(address), ...Object.values(instances.get(address)?.values?.tags ?? {})].filter((v) => typeof v === 'string');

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
    const expressions = withDynamics(cfg.expressions ?? {}, dynamics[blockKey], dynamicGuards[blockKey], key);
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
 * 展開の条件が読めていれば、条件に合うインスタンスにだけ足す。
 */
function withDynamics(expressions, dynamicRefs = {}, guards = {}, key = null) {
  const expands = (name) => !guards[name] || key == null || guards[name].keys.includes(key) === guards[name].when;
  const extra = Object.entries(dynamicRefs)
    .filter(([name, refs]) => refs.length && expressions[name] === undefined && expands(name))
    .map(([name, refs]) => [name, [{ dynamic: { references: refs } }]]);
  return extra.length ? { ...expressions, ...Object.fromEntries(extra) } : expressions;
}

/** resolvedBlocks（ブロック単位）を、インスタンスのアドレスの resolved に変換する */
// 参照に書かれたインスタンスの指定（x.this["raw"]、x.app[0]）
const INDEXED_REF = /^((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\[("[^"]*"|\d+)\]/;

// アドレスの先頭のモジュールの並び（module.m["a"].module.n[0].）
const MODULE_INSTANCES = /^(?:module\.[\w-]+(?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])?\.)*/;
const MODULE_INSTANCE = /module\.([\w-]+)((?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])?)\./g;

/** インスタンスのアドレスのうち、キーを含むモジュールの部分。ルートは空 */
const moduleInstancesOf = (address) => address.match(MODULE_INSTANCES)[0];

/** 2 つのアドレスが、同じモジュールの呼び出しで別のインスタンスに分かれていないか */
function sameModuleInstance(a, b) {
  const [ours, theirs] = [a, b].map((address) => [...moduleInstancesOf(address).matchAll(MODULE_INSTANCE)]);
  const diverged = ours.findIndex((m, i) => theirs[i]?.[1] !== m[1] || theirs[i][2] !== m[2]);
  return diverged < 0 || theirs[diverged]?.[1] !== ours[diverged][1];
}

/** key が、target を区切り（- _ . / :）で囲まれた部分として含むか（domain00-api は domain00 を含むが domain0 は含まない） */
function hasToken(key, target) {
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[-_./:])${escaped}($|[-_./:])`).test(key);
}

// 値の突き合わせに使う属性
const NAME_ATTRS = Object.freeze(['name']);
// 値がリソースの説明で、参照を書く場所ではない属性
const NON_REFERENCE_ATTRS = new Set(['tags', 'tags_all', 'timeouts']);
const IDENTIFIER_ATTRS = Object.freeze(['id', ...NAME_ATTRS, 'url']);
const MIN_IDENTIFIER_LENGTH = 3;

/** text の中に id が 1 語として現れるか（domain01 は domain010 や domain01-api には合わない） */
function mentions(text, id) {
  if (!text.includes(id)) return false;
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w-])${escaped}($|[^\\w-])`).test(text);
}

/** 同じ属性の値（環境変数、ポリシーの JSON など）に名前や識別子が書かれているインスタンス。無ければ null */
function instancesInOwnValues(instances, { ownText, identifiersOf }) {
  const found = instances.filter((a) => identifiersOf(a).some((id) => mentions(ownText, id)));
  return found.length ? found : null;
}

/** キー名の一致で絞った結果を、推定として覚えておく */
function keyNamed(instances, each) {
  instances.forEach((a) => each.keyNamed.add(a));
  return instances;
}

/**
 * 1つのブロックのインスタンスのうち、each の使い方から決まるもの。決まらなければ null。
 *   x["${each.key}-worker"]            : ソースのテンプレートを自分のキーで展開したもの
 *   x[each.key] / x[count.index]       : 自分と同じキー・番号
 *   x[local.m[each.key]]               : locals の map に書かれた値
 *   x[each.value] / x[each.value.k]    : for_each の map に書かれた値（toset や for_each = x.y ならキーそのもの）
 *   map が生成されていて値が読めないとき : 自分の値に書かれた名前・識別子で決める
 *   それも読めないとき                    : 自分のキーに区切りで含まれる名前が1つだけなら、それ（domain00-api → domain00）。推定として記録する
 *   each を使う添字で、値が読めるとき      : 自分の値に書かれたもの（x["${each.key}-worker"] は plan に添字が出ない）
 *   値が未確定のとき                      : 名前に自分のキーを含むもの（domain00 → domain00-worker）。推定として記録する
 */
function eachInstances(block, instances, refs, each) {
  const { prefix, key, values, templates, indirect, localLiterals } = each;
  const withKeys = (keys) => instances.filter((a) => keys.includes(instanceKey(a)));
  const viaLocals = indirect[block.slice(prefix.length)];
  // x[local.m[each.key]] は自分と同じキーを指すわけではない。map に書かれた値が読めなければ決めない
  if (viaLocals) {
    const looked = withKeys(viaLocals.flatMap((name) => localLiterals[name]?.[key] ?? []));
    return looked.length ? looked : null;
  }
  const expanded = withKeys((templates[block.slice(prefix.length)] ?? []).map((t) => t.replaceAll('${each.key}', key)));
  if (expanded.length) return expanded;
  if (refs.some((r) => r === 'each.key' || r === 'count.index') && withKeys([key]).length) return withKeys([key]);
  if (!refs.some((r) => r === 'each.value' || r.startsWith('each.value.'))) return refs.includes('each.key') ? instancesNamedByOwnKey(instances, each) : null;
  if (withKeys(values).length) return withKeys(values);
  const byValue = instancesInOwnValues(instances, each);
  if (byValue) return byValue;
  const inOwnKey = instances.filter((a) => /\D/.test(instanceKey(a) ?? '') && hasToken(key, instanceKey(a)));
  return inOwnKey.length === 1 ? keyNamed(inOwnKey, each) : null;
}

function instancesNamedByOwnKey(instances, each) {
  if (each.known) return instancesInOwnValues(instances, each);
  const named = instances.filter((a) => hasToken(instanceKey(a) ?? '', each.key));
  return named.length ? keyNamed(named, each) : null;
}

// module の map の出力をキーで引く参照（module.net.subnet_ids["public"]）
const MODULE_OUTPUT_KEY = /^module\.[\w-]+\.[\w-]+\["([^"]+)"\]/;

/**
 * module の出力が { for ... } で作った map のとき、plan JSON からは中身が分からず、全インスタンスに解決される。
 * 自分の値に書かれた ID や識別子で決める。値で決まらなければ、参照のキーと添字・タグを突き合わせて絞り
 * （public → x.this["public-0"] や Tier = "public"）、推定として記録する。当てはまるものが無ければ null
 */
function outputKeyInstances(instances, refs, each) {
  const keys = refs.map((r) => r.match(MODULE_OUTPUT_KEY)?.[1]).filter(Boolean);
  if (!keys.length) return null;
  const byValue = instancesInOwnValues(instances, each);
  if (byValue) return byValue;
  const matched = instances.filter((a) => keys.some((k) => each.labelsOf(a).some((label) => hasToken(label, k))));
  return matched.length ? keyNamed(matched, each) : null;
}

/**
 * ブロックの参照をインスタンスに絞る。同じモジュールのインスタンスの中の相手だけが候補（module.m["a"] の中は module.m["a"] を指す）。
 *   x["k"] / x[0]              : そのインスタンスだけ
 *   module.m.out["k"]          : outputKeyInstances
 *   each を使う添字            : eachInstances
 * それ以外はブロックのすべてのインスタンス
 */
function narrowInstances(addresses, refs, each) {
  const reachable = addresses.filter((a) => sameModuleInstance(a, each.moduleInstances));
  const literal = refs.map((r) => r.match(INDEXED_REF)).filter(Boolean).map((m) => ({ block: `${each.prefix}${m[1]}`, address: `${each.moduleInstances}${m[1]}[${m[2]}]` }));
  const kept = new Map([...new Set(reachable.map(stripIndex))].map((block) => {
    const instances = reachable.filter((a) => stripIndex(a) === block);
    const pinned = literal.filter((l) => l.block === block).map((l) => l.address);
    if (pinned.length) return [block, new Set(instances.filter((a) => pinned.includes(a)))];
    const byEach = each.key != null ? eachInstances(block, instances, refs, each) : null;
    return [block, new Set(byEach ?? outputKeyInstances(instances, refs, each) ?? (each.known ? instancesInOwnValues(instances, each) : null) ?? instances)];
  }));
  const narrowed = reachable.filter((a) => kept.get(stripIndex(a)).has(a));
  // each の値が指すブロックは候補の中の 1 つ。値が読めるなら、値に書かれたブロックだけにする
  const viaEach = each.known && refs.some((r) => r.startsWith('each.')) ? instancesInOwnValues(narrowed, each) : null;
  return viaEach ?? narrowed;
}

const isLongForm = (id) => /[:/]/.test(id);
const MAX_SPAN_CUTS = 24;

/**
 * スタックごとの、識別子 → インスタンス。名前は別のリソースと重なるので使わない。
 * 同じ識別子を持つインスタンスのうち、長い形の識別子（: や / を含む）も持つものが本体（id が本体の名前と同じ部品を除く）
 */
function identifierIndex(instances, identifierAttrs, blocks) {
  const attrs = [...IDENTIFIER_ATTRS.filter((attr) => !NAME_ATTRS.includes(attr)), ...identifierAttrs];
  // 式で別のリソースを参照している属性は、相手の識別子の写し（別のリソースの ID をそのまま書いた属性）
  const copied = (r, attr) => (blocks.get(stripIndex(r.address))?.cfg.expressions?.[attr]?.references?.length ?? 0) > 0;
  const idsOf = (r) => attrs.filter((attr) => !copied(r, attr)).map((attr) => r.values?.[attr]).filter((v) => typeof v === 'string' && v.length >= MIN_IDENTIFIER_LENGTH && v !== SENSITIVE);
  const owners = new Map();
  instances.forEach((r, address) => idsOf(r).forEach((id) => {
    const key = `${r.stack ?? ''}|${id}`;
    owners.set(key, [...(owners.get(key) ?? []), address]);
  }));
  const main = (addresses) => {
    const withLongForm = addresses.filter((a) => idsOf(instances.get(a)).some(isLongForm));
    return withLongForm.length ? withLongForm : addresses;
  };
  return { owners: new Map([...owners].map(([key, addresses]) => [key, main(addresses)])), stackOf: (address) => instances.get(address)?.stack ?? '' };
}

/** 文字列の中の、: と / で区切られた範囲。長い形の識別子が値の途中にあるとき（呼び出し用の URI など）に使う */
function spansOf(text) {
  const cuts = [...text.matchAll(/[:/]/g)].map((m) => m.index);
  if (!cuts.length || cuts.length > MAX_SPAN_CUTS) return [];
  const starts = [0, ...cuts.map((c) => c + 1)];
  const ends = [...cuts, text.length];
  return starts.flatMap((start) => ends.filter((end) => end > start).map((end) => text.slice(start, end)));
}

/**
 * 値に書かれた識別子のインスタンス。短い識別子は全体の一致だけを見る（途中で探すとホスト名やパスの一部に当たる）。
 * 事実として扱うのは、文字列の全体が長い形の識別子と一致するとき（末尾の /* は対象の範囲なので除く）だけ。
 * 短い識別子は名前と同じことがあり、途中の長い形は説明文の中かもしれないので、valueTargets に入れて推定にする。
 * 途中の一致は最も長いものだけを使う（/app/db/password の親の /app/db を指さない）
 */
function instancesIdentifiedIn(value, { address, identified: { owners, stackOf }, valueTargets }) {
  const stack = stackOf(address);
  const lookup = (id) => owners.get(`${stack}|${id}`) ?? [];
  const scope = (text) => text.replace(/[/:]\*$/, '');
  const whole = new Set(stringsIn(value).map(scope));
  const words = stringsIn(value).flatMap((text) => text.split(/[\s"',;=()]+/)).map(scope);
  const known = [...new Set(words.flatMap((word) => [word, ...spansOf(word)]).filter(isLongForm))].filter((id) => lookup(id).length);
  const longest = known.filter((id) => !known.some((other) => other !== id && other.includes(id)));
  const exact = longest.filter((id) => whole.has(id)).flatMap(lookup);
  const guessed = [...longest.filter((id) => !whole.has(id)), ...words.filter((word) => !isLongForm(word))].flatMap(lookup).filter((a) => a !== address && !exact.includes(a));
  guessed.forEach((a) => valueTargets.add(a));
  return [...new Set([...exact, ...guessed])].filter((a) => a !== address);
}

/**
 * local を通る参照。ソースが無いと参照先が分からないので、値が読めれば値で決める。
 * 値が未確定なら unreadLocal を残す。必ず指す種類が分かっている読み取りで、候補が 1 つだけなら使う（requiredRefOfType）
 */
function withUnreadLocal(expr, each) {
  if (NON_REFERENCE_ATTRS.has(each.attr)) return expr;
  if (each.known) {
    return { ...expr, resolved: [...new Set([...expr.resolved, ...instancesIdentifiedIn(each.ownValue, each)])] };
  }
  // 一部の参照が読めていても、local の分は読めていない
  const unreadLocal = { modulePath: each.modulePath, stack: each.stack, soleTargets: each.soleTargets, unreadExpressions: each.unreadExpressions };
  each.unreadExpressions.add(unreadLocal);
  return expr.resolved.length ? expr : { ...expr, unreadLocal };
}

/**
 * dynamic のブロックは configuration に式が出ない。ソースが無ければ、値に書かれた識別子から参照を作る。
 * 値が読めないのに中身があるブロックは、読めなかった参照として数える。丸ごと未確定のブロックは計算される値なので数えない
 */
function valueBlocks(ownValues, expressions, each, unknown = {}) {
  const blockAttrs = Object.entries(ownValues).filter(([attr, value]) => expressions[attr] === undefined && value != null && typeof value === 'object' && Object.keys(value).length && !NON_REFERENCE_ATTRS.has(attr));
  const blocks = blockAttrs.map(([attr, value]) => [attr, instancesIdentifiedIn(value, each)]);
  blocks.filter(([attr, found]) => !found.length && anyUnknown(unknown[attr]) && unknown[attr] !== true).forEach(([attr]) => each.unreadExpressions.add(attr));
  return Object.fromEntries(blocks.filter(([, found]) => found.length).map(([attr, resolved]) => [attr, [{ dynamic: { resolved } }]]));
}

function withInstances(expr, toInstances, each) {
  if (Array.isArray(expr)) return expr.map((e) => withInstances(e, toInstances, each));
  if (expr == null || typeof expr !== 'object') return expr;
  const { resolvedBlocks, resolvedRefs, ...rest } = expr;
  const mapped = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === 'references' || k === 'constant_value' ? v : withInstances(v, toInstances, each)]));
  const narrowed = resolvedBlocks ? { ...mapped, resolved: narrowInstances(toInstances(resolvedBlocks), resolvedRefs, each) } : mapped;
  const result = resolvedBlocks?.includes(UNREAD_LOCAL) ? withUnreadLocal(narrowed, each) : narrowed;
  // 入口が名前の一致で選んだ参照は、キー名の一致と同じく推定の関係になる
  if (expr.inferred) result.resolved?.forEach((address) => each.keyNamed.add(address));
  return result;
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

/** after_unknown のどこかに true があるか（部分的に未確定な集合やブロック） */
export const anyUnknown = (mask) => mask === true || (mask != null && typeof mask === 'object' && Object.values(mask).some(anyUnknown));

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
