// plan の値を、詳細パネルで読める設定の木にする。種類ごとの知識を持たず、どのリソースにも同じ規則を当てる。
//   値が決まっている : そのまま出す（ネストしたブロックも、ポリシーのような JSON の文字列も開く）
//   値が未確定       : 式に参照が書かれていれば、参照先を出す。書かれていなければ計算される値（識別子など）なので出さない
//   値が空           : null・空文字・空のリストは出さない（false と 0 は設定なので出す）
//   クラウドの設定でない : IaC の動作オプション（force_destroy など）は出さない
// 値は indexPlan が画面用に残した shown で、sensitive を '(sensitive)' と書いたもの。別の属性に同じ文字列が書かれていても漏れないよう、secrets でも伏せる。
import { shownOf } from './plan.mjs';
import { escapeRegExp } from './values.mjs';

// クラウドの設定ではないもの: IaC の動作オプション、plan の都合の値、同じ内容の別表現
const HIDDEN_KEYS = new Set(['tags_all', 'revoke_rules_on_delete', 'apply_immediately', 'timeouts', 'triggers', 'filename', 'source_code_hash', 'json', 'minified_json']);
const HIDDEN_PREFIX = /^(force_|skip_|wait_for_|track_)/;
const MASK = '********';
const MIN_EMBEDDED_SECRET = 3;
const LONG_SECRET = 1000;

/** @typedef {{ key: string, value?: string, pending?: boolean, children?: ConfigEntry[] }} ConfigEntry */

/** sensitive の文字列が、1 語として現れたら伏せる（識別子の中のアカウント ID など）。短い文字列は無関係な値の一部にも一致するので除く */
export function maskText(text, secrets) {
  const { pattern, long } = secretPattern(secrets);
  const masked = long.reduce((acc, s) => acc.replaceAll(s, MASK), text);
  return pattern ? masked.replace(pattern, MASK) : masked;
}

const patterns = new WeakMap();

/** 秘密の一覧を 1 つの正規表現にする。shop-prod-db の prod は名前の一部で、値ではないので 1 語として見る。長い値は名前にならず、正規表現にも入らない */
function secretPattern(secrets) {
  if (!patterns.has(secrets)) {
    const usable = secrets.filter((s) => s.length >= MIN_EMBEDDED_SECRET).sort((a, b) => b.length - a.length);
    const words = usable.filter((s) => s.length <= LONG_SECRET).map(escapeRegExp);
    patterns.set(secrets, { long: usable.filter((s) => s.length > LONG_SECRET), pattern: words.length ? new RegExp(`(?<![\\w-])(?:${words.join('|')})(?![\\w-])`, 'g') : null });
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

/** 式の参照。x.y.id と x.y が両方あれば、詳しいほうだけ残す */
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
  // ブロックが 1 つだけなら番号の段を挟まない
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

/**
 * @param {import('./plan.mjs').Resource} resource
 * @param {string[]} secrets plan で sensitive になっている文字列
 * @returns {ConfigEntry[]}
 */
export function configOf(resource, secrets = []) {
  const { values, unknown } = shownOf(resource);
  return childEntries(values, unknown, resource.expressions, secrets);
}
