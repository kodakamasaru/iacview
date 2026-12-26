import { shownOf } from './plan/plan.mjs';
import { escapeRegExp } from './plan/values.mjs';
import { ID_ARROW } from './relations/relation.mjs';

const HIDDEN_KEYS = new Set(['tags_all', 'revoke_rules_on_delete', 'apply_immediately', 'timeouts', 'triggers', 'filename', 'source_code_hash', 'json', 'minified_json']);
const HIDDEN_PREFIX = /^(force_|skip_|wait_for_|track_)/;
const MASK = '********';
const MIN_EMBEDDED_SECRET = 3;
const LONG_SECRET = 1000;
const CONTINUES_SAME_WORD = `\\w|(?!${escapeRegExp(ID_ARROW)})-`;

export function maskText(text, secrets) {
  const { pattern, long } = secretPattern(secrets);
  const masked = long.reduce((acc, s) => acc.replaceAll(s, MASK), text);
  return pattern ? masked.replace(pattern, MASK) : masked;
}

const patterns = new WeakMap();

function secretPattern(secrets) {
  if (!patterns.has(secrets)) {
    const usable = secrets.filter((s) => s.length >= MIN_EMBEDDED_SECRET).sort((a, b) => b.length - a.length);
    const words = usable.filter((s) => s.length <= LONG_SECRET).map(escapeRegExp);
    patterns.set(secrets, { long: usable.filter((s) => s.length > LONG_SECRET), pattern: words.length ? new RegExp(`(?<![\\w-])(?:${words.join('|')})(?!${CONTINUES_SAME_WORD})`, 'g') : null });
  }
  return patterns.get(secrets);
}

function parsedJson(text) {
  if (!/^\s*[[{]/.test(text)) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function referencesOf(expr) {
  const refs = expr?.references ?? [];
  return refs.filter((r) => !refs.some((other) => other.startsWith(`${r}.`)));
}

function isObject(value) {
  return value != null && typeof value === 'object';
}

function childEntries(value, unknown, expr, secrets) {
  const keys = [...new Set([...Object.keys(value ?? {}), ...Object.keys(isObject(unknown) ? unknown : {})])].sort();
  return keys.filter((k) => !HIDDEN_KEYS.has(k) && !HIDDEN_PREFIX.test(k)).map((k) => entryOf(k, value?.[k], unknown?.[k], expr?.[k], secrets)).filter(Boolean);
}

function listEntry(key, list, unknown, expr, secrets) {
  const known = (v, i) => !isObject(v) && unknown?.[i] !== true;
  if (list.every(known)) return list.length ? { key, value: list.join(', ') } : null;
  const items = list.map((v, i) => entryOf(String(i + 1), v, unknown?.[i], Array.isArray(expr) ? (expr[i] ?? expr[0]) : expr, secrets)).filter(Boolean);
  if (items.length === 0) return null;
  return { key, children: items.length === 1 && items[0].children ? items[0].children : items };
}

function entryOf(key, value, unknown, expr, secrets) {
  if (unknown === true) {
    const refs = referencesOf(expr);
    return refs.length ? { key, value: refs.join(', '), pending: true } : null;
  }
  if (typeof value === 'string') {
    const masked = maskText(value, secrets);
    const json = parsedJson(masked);
    if (json) return entryOf(key, json, undefined, undefined, secrets);
    return masked === '' ? null : { key, value: masked };
  }
  if (Array.isArray(value)) return listEntry(key, value, unknown, expr, secrets);
  if (isObject(value) || isObject(unknown)) {
    const children = childEntries(value, unknown, expr, secrets);
    return children.length ? { key, children } : null;
  }
  return value == null ? null : { key, value: String(value) };
}

export function configOf(resource, secrets = []) {
  const { values, unknown } = shownOf(resource);
  return childEntries(values, unknown, resource.expressions, secrets);
}
