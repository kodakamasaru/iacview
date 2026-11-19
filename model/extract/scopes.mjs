// 抽出（スコープ）: 中間形の参照を、モジュールをたどってリソースのブロックまで解決する。
//   var.x        → 呼び出し元の module ブロックに渡された式
//   module.m.out → 子モジュールの output の式
//   local.x      → .tf の locals ブロック（configuration に中身が無いのでソースから読む）
import { stripIndex } from './address.mjs';
import { NON_RESOURCE_ROOTS } from './terraform/syntax.mjs';

/** 式の中の references をすべて集める（ネストしたブロックを含む） */
export function referencesIn(expr) {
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

/** module.x そのもの（output の値が子モジュール全体） */
const isWholeModule = (ref) => {
  const parts = stripIndex(ref).split('.');
  return parts.length === 2 && parts[0] === 'module';
};

export function buildScopes(rootConfig) {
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
export const UNREAD_LOCAL = 'local:unread';

export function createResolver(scopes, blockKeys, locals, moduleMapArgs = {}) {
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
      // output が子モジュール全体だけを返す（output "inner" { value = module.child }）なら、参照の残り（module.m.inner.out の .out）でその子の output に絞る。
      // 詳しい参照が並ぶ粗い参照（module.child.out と並ぶ module.child）や、子にその名前の output が無いもの（for 式・オブジェクト）は絞らない
      const rest = t.slice(3);
      const hasOutput = (r) => Boolean(child?.children.get(stripIndex(r).split('.')[1])?.config.outputs?.[rest[0]]);
      const narrowed = (refs) => (rest.length ? specificRefs(refs).map((r) => (isWholeModule(r) && hasOutput(r) ? `${r}.${rest.join('.')}` : r)) : refs);
      result = child ? names.flatMap((n) => viaRefs(narrowed(referencesIn(outputs[n]?.expression)), child)) : [];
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
export function annotate(expr, scope, resolve, eachBlocks = [], expand = (refs) => refs) {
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
export function localEntryRefs(lookups = {}, maps = {}, key = null) {
  return (refs) =>
    refs.flatMap((ref) => {
      const name = stripIndex(ref).split('.')[1];
      if (!ref.startsWith('local.') || !Object.hasOwn(lookups, name)) return [ref];
      const entries = lookups[name].map((k) => maps[name]?.[k === 'each.key' ? key : k]);
      return entries.every(Boolean) ? entries.flat() : [ref];
    });
}

/** for_each の式から、たどり着く var の名前（local を経由していれば locals の中も見る） */
export function varNamesOf(refs, scope, locals, seen = new Set()) {
  return refs.flatMap((r) => {
    const [root, name] = stripIndex(r).split('.');
    if (root === 'var') return [name];
    if (root !== 'local' || seen.has(name)) return [];
    return varNamesOf(locals[scope.path]?.[name] ?? [], scope, locals, new Set(seen).add(name));
  });
}

/**
 * each.value が指すリソース。モジュールに「キーごとの設定を並べた map」が渡されていて、
 * そのキーの分の参照が分かれば、それだけを使う（分からなければ for_each の式全体の参照）。
 */
export function eachBlocksFor(cfg, scope, key, resolve, locals, moduleMapArgs, localMaps, inlineEntries = {}) {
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
export function eachValuesFor(cfg, scope, key, locals, localMapLiterals, moduleMapLiterals) {
  if (key == null) return [];
  const forEachRefs = referencesIn(cfg.for_each_expression);
  const fromLocals = forEachRefs.filter((r) => r.startsWith('local.')).flatMap((r) => localMapLiterals[scope.path]?.[r.split('.')[1]]?.[key] ?? []);
  const fromVars = [...new Set(varNamesOf(forEachRefs, scope, locals))].flatMap((v) => moduleMapLiterals[scope.path]?.[v]?.[key] ?? []);
  return [key, ...fromLocals, ...fromVars];
}
