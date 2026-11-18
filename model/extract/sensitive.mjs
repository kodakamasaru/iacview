// 抽出（機密）: plan で sensitive になっている値を見つけ、判定が読む形と画面に出す形に分ける。
import { buildScopes, referencesIn, varNamesOf } from './scopes.mjs';
import { stripIndex } from './address.mjs';
import { stringsIn } from './values.mjs';

/** 伏せた値の印。入口はマスクの代わりに、値としてこの文字列を書いてもよい */
export const SENSITIVE = '(sensitive)';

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

export function walkResources(mod) {
  return mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(walkResources)] : [];
}

/** 値がほかの場所に現れるときの形。JSON の中ではエスケープされ（jsonencode は & < > も）、複数行の値は行ごとに字下げされる */
function writtenForms(secret) {
  const json = JSON.stringify(secret).slice(1, -1);
  return [secret, json, json.replace(/[&<>]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`), ...secret.split('\n').map((line) => line.trim())];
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

/** plan で sensitive になっている文字列（別の属性やコード片に書かれていたら伏せるため） */
export function sensitiveStrings(plan) {
  const masks = masksOf(plan);
  const fromValues = [plan.prior_state?.values, plan.planned_values]
    .flatMap((state) => walkResources(state?.root_module))
    .flatMap((r) => (masks.get(r.address) ?? []).flatMap((mask) => sensitiveLeaves(r.values, mask)));
  const fromChanges = (plan.resource_changes ?? []).flatMap((c) =>
    (masks.get(c.address) ?? []).flatMap((mask) => [...sensitiveLeaves(c.change?.before, mask), ...sensitiveLeaves(c.change?.after, mask)]),
  );
  return [...new Set([...fromValues, ...fromChanges, ...sensitiveInputs(plan)].flatMap(writtenForms))].filter(Boolean);
}

/** sensitive_values / after_sensitive で true になっている値を伏せる。null は値が無いと分かっているので伏せない */
export function redact(values, mask) {
  if (mask === true) return values == null ? values : SENSITIVE;
  if (mask == null || mask === false || values == null || typeof values !== 'object') return values;
  if (Array.isArray(values)) return values.map((v, i) => redact(v, Array.isArray(mask) ? mask[i] : undefined));
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, redact(v, mask[k])]));
}

/**
 * 伏せた値を取り除き、after_unknown と同じ形の木（hidden）に分ける。
 * 値が読めないことは未確定と同じなので、判定は 1 つの読み方で済む
 */
export function splitHidden(value) {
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
export function withHidden(unknown, hidden) {
  if (!hidden) return unknown;
  if (unknown === true || hidden === true) return true;
  if (Array.isArray(hidden)) return hidden.map((h, i) => withHidden(unknown?.[i], h) ?? false);
  return { ...unknown, ...Object.fromEntries(Object.entries(hidden).map(([k, h]) => [k, withHidden(unknown?.[k], h)])) };
}

/**
 * アドレスごとの sensitive のマスクをすべて集める。
 * 適用済みのリソースを更新する plan では、planned_values の sensitive_values に無い属性が
 * after_sensitive や prior_state にだけ true になっていることがあるので、1 つだけを見ると値が漏れる
 */
export function masksOf(plan) {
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
