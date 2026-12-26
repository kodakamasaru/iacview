import { instanceKey, stripIndex } from './address.mjs';
import { UNREAD_LOCAL } from './scopes.mjs';
import { SENSITIVE } from '../secrets/sensitive.mjs';
import { anyUnknown, escapeRegExp, stringsIn } from './values.mjs';

const INDEXED_REF = /^((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\[("[^"]*"|\d+)\]/;

const MODULE_INSTANCES = /^(?:module\.[\w-]+(?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])?\.)*/;
const MODULE_INSTANCE = /module\.([\w-]+)((?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])?)\./g;

export const moduleInstancesOf = (address) => address.match(MODULE_INSTANCES)[0];

function sameModuleInstance(a, b) {
  const [ours, theirs] = [a, b].map((address) => [...moduleInstancesOf(address).matchAll(MODULE_INSTANCE)]);
  const diverged = ours.findIndex((m, i) => theirs[i]?.[1] !== m[1] || theirs[i][2] !== m[2]);
  return diverged < 0 || theirs[diverged]?.[1] !== ours[diverged][1];
}

function hasToken(key, target) {
  return new RegExp(`(^|[-_./:])${escapeRegExp(target)}($|[-_./:])`).test(key);
}

const NAME_ATTRS = Object.freeze(['name']);
const NON_REFERENCE_ATTRS = new Set(['tags', 'tags_all', 'timeouts']);
export const IDENTIFIER_ATTRS = Object.freeze(['id', ...NAME_ATTRS, 'url']);
export const MIN_IDENTIFIER_LENGTH = 3;

function mentions(text, id) {
  if (!text.includes(id)) return false;
  return new RegExp(`(^|[^\\w-])${escapeRegExp(id)}($|[^\\w-])`).test(text);
}

function instancesInOwnValues(instances, { ownText, identifiersOf }) {
  const found = instances.filter((a) => identifiersOf(a).some((id) => mentions(ownText, id)));
  return found.length ? found : null;
}

function keyNamed(instances, each) {
  instances.forEach((a) => each.keyNamed.add(a));
  return instances;
}

const NOT_APPLICABLE = Symbol('not applicable');
const UNNARROWED = null;
const foundOr = (found, otherwise) => (found?.length ? found : otherwise);
const refersEachValue = (refs) => refs.some((r) => r === 'each.value' || r.startsWith('each.value.'));

function byOwnValuesOrInferredKeyName(instances, each) {
  if (each.known) return instancesInOwnValues(instances, each);
  const named = instances.filter((a) => hasToken(instanceKey(a) ?? '', each.key));
  return named.length ? keyNamed(named, each) : UNNARROWED;
}

const EACH_STAGES = Object.freeze([
  function keysFromLocalMapOrUnnarrowed({ viaLocals, localLiterals, key, withKeys }) {
    if (!viaLocals) return NOT_APPLICABLE;
    return foundOr(withKeys(viaLocals.flatMap((name) => localLiterals[name]?.[key] ?? [])), UNNARROWED);
  },
  function keysFromTemplate({ templates, blockName, key, withKeys }) {
    return foundOr(withKeys((templates[blockName] ?? []).map((t) => t.replaceAll('${each.key}', key))), NOT_APPLICABLE);
  },
  function sameKey({ refs, key, withKeys }) {
    return refs.some((r) => r === 'each.key' || r === 'count.index') ? foundOr(withKeys([key]), NOT_APPLICABLE) : NOT_APPLICABLE;
  },
  function withoutEachValueInferredFromKeyName({ refs, instances, each }) {
    if (refersEachValue(refs)) return NOT_APPLICABLE;
    return refs.includes('each.key') ? byOwnValuesOrInferredKeyName(instances, each) : UNNARROWED;
  },
  function keysInEachValue({ values, withKeys }) {
    return foundOr(withKeys(values), NOT_APPLICABLE);
  },
  function mentionedInOwnValues({ instances, each }) {
    return instancesInOwnValues(instances, each) ?? NOT_APPLICABLE;
  },
  function inferredFromSoleKeyNameInEachKey({ instances, key, each }) {
    const inOwnKey = instances.filter((a) => /\D/.test(instanceKey(a) ?? '') && hasToken(key, instanceKey(a)));
    return inOwnKey.length === 1 ? keyNamed(inOwnKey, each) : UNNARROWED;
  },
]);

function eachInstances(block, instances, refs, each) {
  const { prefix, key, values, templates, indirect, localLiterals } = each;
  const blockName = block.slice(prefix.length);
  const withKeys = (keys) => instances.filter((a) => keys.includes(instanceKey(a)));
  const context = { instances, refs, each, key, values, templates, localLiterals, blockName, viaLocals: indirect[blockName], withKeys };
  for (const stage of EACH_STAGES) {
    const found = stage(context);
    if (found !== NOT_APPLICABLE) return found;
  }
  return UNNARROWED;
}

const MODULE_OUTPUT_KEY = /^module\.[\w-]+\.[\w-]+\["([^"]+)"\]/;

function outputKeyInstances(instances, refs, each) {
  const keys = refs.map((r) => r.match(MODULE_OUTPUT_KEY)?.[1]).filter(Boolean);
  if (!keys.length) return null;
  const byValue = instancesInOwnValues(instances, each);
  if (byValue) return byValue;
  const matched = instances.filter((a) => keys.some((k) => each.labelsOf(a).some((label) => hasToken(label, k))));
  return matched.length ? keyNamed(matched, each) : null;
}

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
  const viaEach = each.known && refs.some((r) => r.startsWith('each.')) ? instancesInOwnValues(narrowed, each) : null;
  return viaEach ?? narrowed;
}

const isLongForm = (id) => /[:/]/.test(id);
const MAX_SPAN_CUTS = 24;

export function identifierIndex(instances, identifierAttrs, blocks) {
  const attrs = [...IDENTIFIER_ATTRS.filter((attr) => !NAME_ATTRS.includes(attr)), ...identifierAttrs];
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

function spansOf(text) {
  const cuts = [...text.matchAll(/[:/]/g)].map((m) => m.index);
  if (!cuts.length || cuts.length > MAX_SPAN_CUTS) return [];
  const starts = [0, ...cuts.map((c) => c + 1)];
  const ends = [...cuts, text.length];
  return starts.flatMap((start) => ends.filter((end) => end > start).map((end) => text.slice(start, end)));
}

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

function withUnreadLocal(expr, each) {
  if (NON_REFERENCE_ATTRS.has(each.attr)) return expr;
  if (each.known) {
    return { ...expr, resolved: [...new Set([...expr.resolved, ...instancesIdentifiedIn(each.ownValue, each)])] };
  }
  const unreadLocal = { modulePath: each.modulePath, stack: each.stack, soleTargets: each.soleTargets, unreadExpressions: each.unreadExpressions };
  each.unreadExpressions.add(unreadLocal);
  return expr.resolved.length ? expr : { ...expr, unreadLocal };
}

export function valueBlocks(ownValues, expressions, each, unknown = {}) {
  const blockAttrs = Object.entries(ownValues).filter(([attr, value]) => expressions[attr] === undefined && value != null && typeof value === 'object' && Object.keys(value).length && !NON_REFERENCE_ATTRS.has(attr));
  const blocks = blockAttrs.map(([attr, value]) => [attr, instancesIdentifiedIn(value, each)]);
  blocks.filter(([attr, found]) => !found.length && anyUnknown(unknown[attr]) && unknown[attr] !== true).forEach(([attr]) => each.unreadExpressions.add(attr));
  return Object.fromEntries(blocks.filter(([, found]) => found.length).map(([attr, resolved]) => [attr, [{ dynamic: { resolved } }]]));
}

export function withInstances(expr, toInstances, each) {
  if (Array.isArray(expr)) return expr.map((e) => withInstances(e, toInstances, each));
  if (expr == null || typeof expr !== 'object') return expr;
  const { resolvedBlocks, resolvedRefs, ...rest } = expr;
  const mapped = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === 'references' || k === 'constant_value' ? v : withInstances(v, toInstances, each)]));
  const narrowed = resolvedBlocks ? { ...mapped, resolved: narrowInstances(toInstances(resolvedBlocks), resolvedRefs, each) } : mapped;
  const result = resolvedBlocks?.includes(UNREAD_LOCAL) ? withUnreadLocal(narrowed, each) : narrowed;
  if (expr.inferred) result.resolved?.forEach((address) => each.keyNamed.add(address));
  return result;
}
