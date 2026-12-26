import { isGoneAfterApply } from '../../../iac/terraform/changes.mjs';
import { instanceKey, stripIndex } from './address.mjs';
import { IDENTIFIER_ATTRS, MIN_IDENTIFIER_LENGTH, identifierIndex, moduleInstancesOf, valueBlocks, withInstances } from './instances.mjs';
import { annotate, buildScopes, createResolver, eachBlocksFor, eachValuesFor, localEntryRefs } from './scopes.mjs';
import { SENSITIVE, masksOf, redact, splitHidden, walkResources, withHidden } from '../secrets/sensitive.mjs';
import { anyUnknown } from './values.mjs';

export function indexPlan(plan, { locals = {}, dynamics = {}, moduleMapArgs = {}, localMaps = {}, localMapLiterals = {}, moduleMapLiterals = {}, indexTemplates = {}, indirectIndexes = {}, localLookups = {}, inlineForEach = {}, identifierAttrs = [] } = {}) {
  const rootConfig = plan?.configuration?.root_module;
  if (!rootConfig || typeof rootConfig !== 'object') {
    throw new Error('configuration.root_module なし（中間形が必要）');
  }

  const changes = new Map((plan.resource_changes ?? []).map((r) => [r.address, r]));
  const fromChanges = [...changes.values()].map((c) => ({ ...c, values: c.change?.after ?? {}, sensitive_values: c.change?.after_sensitive }));
  const gone = new Set([...changes.values()].filter(isGoneAfterApply).map((c) => c.address));
  const instances = new Map(
    [...byAddressEarlierWins([...walkResources(plan.planned_values?.root_module)], [...walkResources(plan.prior_state?.values?.root_module)], fromChanges)].filter(([address]) => !gone.has(address)),
  );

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

  const labelsOf = (address) => [instanceKey(address)].filter((v) => typeof v === 'string');

  const annotatedCache = new Map();
  const identifiersOf = (address) => {
    const values = instances.get(address)?.values ?? {};
    return [...IDENTIFIER_ATTRS, ...identifierAttrs].map((attr) => values[attr]).filter((v) => typeof v === 'string' && v.length >= MIN_IDENTIFIER_LENGTH && v !== SENSITIVE);
  };
  const identified = identifierIndex(instances, identifierAttrs, blocks);
  const annotatedFor = (address, blockKey, key) => {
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

function byAddressEarlierWins(...listsByPriority) {
  return new Map(listsByPriority.toReversed().flat().filter((r) => r.address && r.type).map((r) => [r.address, r]));
}

function withDynamics(expressions, dynamicRefs = {}, values = {}, unknown = {}) {
  const expands = (name) => !(Array.isArray(values[name]) && values[name].length === 0 && !anyUnknown(unknown[name]));
  const extra = Object.entries(dynamicRefs)
    .filter(([name, refs]) => refs.length && expressions[name] === undefined && expands(name))
    .map(([name, refs]) => [name, [{ dynamic: { references: refs } }]]);
  return extra.length ? { ...expressions, ...Object.fromEntries(extra) } : expressions;
}

export function exprAt(expressions, path) {
  return path.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), expressions);
}

export const sameStack = (a, b) => a.stack === b.stack;

export function refsOfType(expr, index, ...types) {
  return refsOf(expr, index).filter((a) => types.includes(index.get(a).type));
}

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

export function refsOf(expr, index) {
  return (expr?.resolved ?? []).filter((a) => index.has(a));
}

export function allRefsOf(expr, index) {
  if (expr == null || typeof expr !== 'object') return [];
  const own = Array.isArray(expr.resolved) || Array.isArray(expr.references) ? refsOf(expr, index) : [];
  const nested = Object.entries(expr)
    .filter(([key]) => !['references', 'constant_value', 'resolved'].includes(key))
    .flatMap(([, value]) => allRefsOf(value, index));
  return [...new Set([...own, ...nested])];
}

const EXPRESSION_KEYS = new Set(['references', 'constant_value', 'resolved']);

export function refsAtKeys(expr, matches, index) {
  if (Array.isArray(expr)) return expr.flatMap((e) => refsAtKeys(e, matches, index));
  if (expr == null || typeof expr !== 'object') return [];
  return Object.entries(expr)
    .filter(([key]) => !EXPRESSION_KEYS.has(key))
    .flatMap(([key, value]) => (matches(key) ? allRefsOf(value, index) : refsAtKeys(value, matches, index)));
}

export function refsAtPath(expr, segments, index) {
  if (Array.isArray(expr)) return expr.flatMap((e) => refsAtPath(e, segments, index));
  if (expr == null || typeof expr !== 'object') return [];
  if (!segments.length || segments[0] === '*' || Object.keys(expr).some((key) => EXPRESSION_KEYS.has(key))) return allRefsOf(expr, index);
  const [segment, ...rest] = segments;
  return refsAtPath(expr[segment], rest, index);
}

export const blocksOf = (tree) => (Array.isArray(tree) ? tree.filter((block) => block != null) : []);

export function constOf(expr) {
  return expr?.constant_value;
}

export function resourcesOfType(index, type, mode = 'managed') {
  return [...index.values()].filter((r) => r.type === type && r.mode === mode);
}

export function referencing(index, address, type) {
  return resourcesOfType(index, type).filter((r) => allRefsOf(r.expressions, index).includes(address));
}

export const UNKNOWN = Symbol('unknown');

export const isWritten = (r, path) => exprAt(r.expressions, path) !== undefined;

export const shownOf = (resource) => resource.shown ?? resource;

export function valueAt(resource, path) {
  const keys = path.split('.');
  const pick = (obj) => keys.reduce((cur, k) => (cur == null ? undefined : cur[k]), obj);
  if (pick(resource.unknown) === true) return UNKNOWN;
  return pick(resource.values);
}
