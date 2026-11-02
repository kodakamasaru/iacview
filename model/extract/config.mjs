// plan の値を、詳細パネルで読める設定の木にする。種類ごとの知識を持たず、どのリソースにも同じ規則を当てる。
//   値が決まっている : そのまま出す（ネストしたブロックも、ポリシーのような JSON の文字列も開く）
//   値が未確定       : 式に参照が書かれていれば、参照先を出す。書かれていなければ計算される値（識別子など）なので出さない
//   値が空           : null・空文字・空のリストは出さない（false と 0 は設定なので出す）
//   クラウドの設定でない : IaC の動作オプション（force_destroy など）は出さない
// 値は indexPlan が画面用に残した shown で、sensitive を '(sensitive)' と書いたもの。別の属性に同じ文字列が書かれていても漏れないよう、secrets でも伏せる。
import { shownOf } from './plan.mjs';

// クラウドの設定ではないもの: IaC の動作オプション、plan の都合の値、同じ内容の別表現
const HIDDEN_KEYS = new Set(['tags_all', 'revoke_rules_on_delete', 'apply_immediately', 'timeouts', 'triggers', 'filename', 'source_code_hash', 'json', 'minified_json']);
const HIDDEN_PREFIX = /^(force_|skip_|wait_for_|track_)/;
const MASK = '********';
const ALREADY_HIDDEN = '(sensitive)';
const MIN_EMBEDDED_SECRET = 3;
// 機密の名前の語。どの入口もここの語だけを使う。名前は区切りをそろえてから当てる（apiKey、API-KEY、api_key は同じ）
// 名前のどこにあっても機密を示す語
const SECRET_WORDS = 'passw(?:or)?d|passphrase|secret|token|private_?key|access_?key';
// 語尾にあるときだけ機密を示す語（SECRET_ARN、TOKEN_TTL、API_KEY_SOURCE は機密の値ではない）。PASS と PWD は単独の語か DB の後だけ（BYPASS、COMPASS は違う）。PWD 単独は作業ディレクトリ
const SECRET_END = new RegExp(`(?:${SECRET_WORDS}|(?:api|auth|secret)_?key|pre_?shared_?key|connection_?string|host_key_body|(?:secret|token|api_key)_(?:string|value)|(?:^|_|db)pass|(?:_|db)pwd)$`);
const SECRET_PART = new RegExp(SECRET_WORDS);
// 語尾が KEY だけの環境変数は、名前では決まらない（STRIPE_KEY と S3_KEY、PARTITION_KEY）。
// 鍵は 1 語の長い文字列で、場所や識別子は区切りを含むか短いので、値の形で分ける。小文字の属性（hash_key）はプロバイダのスキーマが sensitive を決める
const ENV_KEY_NAME = /^[A-Z][A-Z0-9_]*_KEY$/;
const NOT_KEY_VALUE = /[/:.\s$]/;
const MIN_KEY_LENGTH = 12;

/** @typedef {{ key: string, value?: string, pending?: boolean, children?: ConfigEntry[] }} ConfigEntry */

const wordsOf = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replaceAll('-', '_').toLowerCase();

/** 名前だけで機密と読めるか */
export const isSecretName = (name) => typeof name === 'string' && SECRET_END.test(wordsOf(name));

/** 名前のどこかに機密の語があるか。値でなく説明の属性（SECRET_ARN）も含むので、コード片に直書きした文字列にだけ使う */
export const mentionsSecret = (name) => SECRET_PART.test(wordsOf(name));

const isEnvKey = (name, value) => ENV_KEY_NAME.test(name) && String(value).length >= MIN_KEY_LENGTH && !NOT_KEY_VALUE.test(value);

/** 名前と値の形から機密と読める値か。真偽値は設定なので伏せない */
export function isSecretValue(name, value) {
  return typeof name === 'string' && (isSecretName(name) || isEnvKey(name, value)) && !['', ALREADY_HIDDEN].includes(value) && ['string', 'number'].includes(typeof value);
}

/** 名前から機密と読める値を伏せる */
export const maskByName = (name, value) => (isSecretValue(name, value) ? MASK : value);

/** sensitive だった値が文字列リテラルとして書かれていたら伏せる（属性名で判別できない value = "..." など） */
export function maskLiterals(code, secrets) {
  return secrets.reduce((acc, s) => acc.replaceAll(`"${s}"`, '"********"'), code);
}

/** sensitive の文字列を、値の途中に入っていても伏せる（識別子の中のアカウント ID など）。短い文字列は無関係な値の一部にも一致するので除く */
export function maskText(text, secrets) {
  return secretPatterns(secrets).reduce((acc, pattern) => acc.replace(pattern, MASK), text);
}

const patterns = new WeakMap();

const SECRETS_PER_PATTERN = 2000;

/** 秘密の一覧を正規表現にする。長い順に並べ、短い値が長い値の途中を先に取らないようにする。巨大な一覧は 1 つの式に入らないので分ける */
function secretPatterns(secrets) {
  if (!patterns.has(secrets)) {
    const usable = secrets.filter((s) => s.length >= MIN_EMBEDDED_SECRET).sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const chunks = Array.from({ length: Math.ceil(usable.length / SECRETS_PER_PATTERN) }, (_, i) => usable.slice(i * SECRETS_PER_PATTERN, (i + 1) * SECRETS_PER_PATTERN));
    patterns.set(secrets, chunks.map((chunk) => new RegExp(chunk.join('|'), 'g')));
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
  // 環境変数は { name = "DB_PASSWORD", value = "..." } の形でも書かれる
  const nameOfValue = (k) => (k === 'value' ? value?.name : k);
  const shown = (k) => (unknown?.[k] === true ? value?.[k] : maskByName(nameOfValue(k), value?.[k]));
  return keys.filter((k) => !HIDDEN_KEYS.has(k) && !HIDDEN_PREFIX.test(k)).map((k) => entryOf(k, shown(k), unknown?.[k], expr?.[k], secrets)).filter(Boolean);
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
