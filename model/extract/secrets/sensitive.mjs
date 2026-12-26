import { buildScopes, referencesIn, varNamesOf } from '../plan/scopes.mjs';
import { stripIndex } from '../plan/address.mjs';
import { stringsIn } from '../plan/values.mjs';

export const SENSITIVE = '(sensitive)';

function sensitiveLeaves(values, mask) {
  if (mask === true) return stringsIn(values);
  if (mask == null || typeof mask !== 'object' || values == null || typeof values !== 'object') return [];
  return Object.keys(mask).flatMap((k) => sensitiveLeaves(values[k], mask[k]));
}

function maskPaths(mask, path = []) {
  if (mask === true) return [path];
  if (mask == null || typeof mask !== 'object') return [];
  return Object.entries(mask).flatMap(([k, v]) => maskPaths(v, [...path, Array.isArray(mask) ? Number(k) : k]));
}

export function walkResources(mod) {
  return mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(walkResources)] : [];
}

// https://github.com/golang/go/blob/master/src/encoding/json/encode.go
// https://github.com/zclconf/go-cty/blob/main/cty/json/marshal.go
const ESCAPED_BY_JSONENCODE = /[&<>\u2028\u2029]/g;
const unicodeEscape = (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

function writtenForms(secret) {
  const inJson = JSON.stringify(secret).slice(1, -1);
  const inJsonencode = inJson.replace(ESCAPED_BY_JSONENCODE, unicodeEscape);
  const indentedLines = secret.split('\n').map((line) => line.trim());
  return [secret, inJson, inJsonencode, ...indentedLines];
}

const isSensitiveVar = (plan, name) => plan.configuration?.root_module?.variables?.[name]?.sensitive === true;

export function publicVariable(plan, name) {
  return isSensitiveVar(plan, name) ? undefined : plan.variables?.[name]?.value;
}

export function sensitiveInputs(plan) {
  const variables = Object.keys(plan.variables ?? {}).filter((name) => isSensitiveVar(plan, name)).flatMap((name) => stringsIn(plan.variables[name].value));
  const outputs = [plan.prior_state?.values, plan.planned_values].flatMap((state) => Object.values(state?.outputs ?? {})).filter((o) => o.sensitive).flatMap((o) => stringsIn(o.value));
  const changes = Object.values(plan.output_changes ?? {}).flatMap((c) => [...sensitiveLeaves(c.before, c.before_sensitive), ...sensitiveLeaves(c.after, c.after_sensitive)]);
  return [...variables, ...outputs, ...changes, ...stringsIn(plan.sensitive_strings ?? [])];
}

function publishedLeaves(values, mask) {
  if (mask === true) return [];
  if (typeof values === 'string') return [values];
  if (values == null || typeof values !== 'object') return [];
  return Object.keys(values).flatMap((k) => publishedLeaves(values[k], mask?.[k]));
}

const withoutAttrs = (mask, attrs) => (attrs.length && mask && typeof mask === 'object' && !Array.isArray(mask) ? Object.fromEntries(Object.entries(mask).filter(([key]) => !attrs.includes(key))) : mask);

function markedValues(plan) {
  const fromStates = [plan.prior_state?.values, plan.planned_values].flatMap((state) => walkResources(state?.root_module)).map((r) => ({ type: r.type, values: r.values, mask: r.sensitive_values }));
  const fromChanges = (plan.resource_changes ?? []).flatMap((c) => [
    { type: c.type, values: c.change?.before, mask: c.change?.before_sensitive },
    { type: c.type, values: c.change?.after, mask: c.change?.after_sensitive },
  ]);
  return [...fromStates, ...fromChanges];
}

function markPath(mask, values, [head, ...rest]) {
  if (mask === true) return mask;
  const own = mask && typeof mask === 'object' && !Array.isArray(mask) ? mask : {};
  if (rest.length === 0) return { ...own, [head]: true };
  const inner = values?.[head];
  if (Array.isArray(inner)) return { ...own, [head]: inner.map((item, i) => markPath(Array.isArray(own[head]) ? own[head][i] : undefined, item, rest)) };
  if (inner && typeof inner === 'object') return { ...own, [head]: markPath(own[head], inner, rest) };
  return mask;
}

const withSchemaMarks = (mask, paths, values) => paths.reduce((marked, path) => markPath(marked, values, path.split('.')), mask);

export function sensitiveStrings(plan, alwaysMarkedAttrsOf = () => [], schemaSensitiveOf = () => []) {
  const marked = markedValues(plan).map((entry) => ({
    ...entry,
    mask: entry.type ? withSchemaMarks(entry.mask, schemaSensitiveOf(entry.type), entry.values) : entry.mask,
    always: entry.type ? alwaysMarkedAttrsOf(entry.type, entry.values ?? {}) : [],
  }));
  const published = new Set(marked.flatMap(({ values, mask }) => publishedLeaves(values, mask)));
  const definite = marked.flatMap(({ values, mask, always }) => sensitiveLeaves(values, withoutAttrs(mask, always)));
  const unlessPublished = marked.flatMap(({ values, mask, always }) => always.flatMap((attr) => sensitiveLeaves(values?.[attr], mask?.[attr]))).filter((s) => !published.has(s));
  return [...new Set([...definite, ...unlessPublished, ...sensitiveInputs(plan)].flatMap(writtenForms))].filter(Boolean);
}

export function redact(values, mask) {
  if (mask === true) return values == null ? values : SENSITIVE;
  if (mask == null || mask === false || values == null || typeof values !== 'object') return values;
  if (Array.isArray(values)) return values.map((v, i) => redact(v, Array.isArray(mask) ? mask[i] : undefined));
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, redact(v, mask[k])]));
}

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

export function withHidden(unknown, hidden) {
  if (!hidden) return unknown;
  if (unknown === true || hidden === true) return true;
  if (Array.isArray(hidden)) return hidden.map((h, i) => withHidden(unknown?.[i], h) ?? false);
  return { ...unknown, ...Object.fromEntries(Object.entries(hidden).map(([k, h]) => [k, withHidden(unknown?.[k], h)])) };
}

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

export function sensitiveExpressions(plan, locals = {}) {
  const found = new Map();
  const add = (block, paths) => found.set(block, [...(found.get(block) ?? []), ...paths]);
  const passedVars = (scope, block, expr) => {
    const refs = referencesIn(expr);
    if (refs.some((r) => r.startsWith('each.value'))) add(block, [['for_each']]);
    return [...new Set(varNamesOf(refs, scope, locals))];
  };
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
