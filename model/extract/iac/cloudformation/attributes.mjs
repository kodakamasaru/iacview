// 入口（CloudFormation）: Properties を Terraform の属性の形にする、種類によらない規則。
//   既定は PascalCase → snake_case、ネストはブロック（1 要素の配列）、Tags は map
//   中間形の values / expressions / unknown / sensitive への分解もここで行う
import { readFileSync } from 'node:fs';
import { Expr, jsonOf, summarize } from './intrinsics.mjs';
import { snake } from './types.mjs';

export const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
export const isObject = (v) => v != null && typeof v === 'object' && !(v instanceof Expr) && !Array.isArray(v);

// 自由な形の JSON を持つ属性。Terraform では JSON の文字列
const JSON_PROPERTIES = new Set([
  'AccessPolicies', 'AccessPolicy', 'AssumeRolePolicyDocument', 'DeliveryPolicy', 'EventPattern', 'FileSystemPolicy', 'FilterPolicy', 'InputParameters',
  'KeyPolicy', 'PolicyDocument', 'PolicyText', 'RedriveAllowPolicy', 'RedrivePolicy', 'RepositoryPolicyText', 'ResourcePolicy', 'ResourcePolicyDocument',
]);
const NUMERIC_ATTRS = new Set([
  'allocated_storage', 'backup_retention_period', 'batch_size', 'delay_seconds', 'desired_count', 'from_port', 'health_check_grace_period_seconds', 'iops', 'max_allocated_storage',
  'max_message_size', 'memory_size', 'message_retention_seconds', 'port', 'read_capacity', 'receive_wait_time_seconds', 'retention_in_days', 'shard_count', 'timeout', 'to_port', 'ttl',
  'visibility_timeout_seconds', 'write_capacity',
]);
// Tags 以外の名前のタグ
const TAG_PROPERTIES = new Set(['Tags', 'FileSystemTags', 'HostedZoneTags']);
// 伏せる属性。種類ごとの属性は AWS プロバイダのスキーマの sensitive（sensitive-attributes.json）。
// 名前が Terraform と違う属性や Terraform に無い種類のために、語尾でも決める（真偽値の manage_master_user_password などは文字列でないので当たらない）
const SENSITIVE_OF_TYPE = JSON.parse(readFileSync(new URL('./sensitive-attributes.json', import.meta.url), 'utf8'));
// token と secret は単独の名前だけ（service_token は ARN、generate_secret は真偽値）
const SENSITIVE_NAME = /^(?:token|secret)$|(?:^|_)(?:password|passphrase|pre_?shared_key|private_key|host_key_body|secret_key|secret_access_key|client_secret|auth_key|api_key|api_key_value|secret_string|token_value|connection_string|(?:wallet|app|api_key|shared)_secret|(?:auth|access|refresh|api|bearer|jwt|sas|hec|secret|o_?auth)_token)$/;
export const isSensitive = (type, attr) => SENSITIVE_OF_TYPE[type]?.includes(attr) || SENSITIVE_NAME.test(attr ?? '');

const coerceScalar = (value, attr) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return NUMERIC_ATTRS.has(attr) && typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
};

/** 木の中の値を読む。途中が式なら中身は読めないので、その先はすべて同じ式になる */
export const at = (tree, ...path) => path.reduce((node, key) => (node instanceof Expr ? node : node?.[key]), tree);

/** 列から条件に合う項目を探す。式の項目はどれか読めないので、合う項目が無ければその式にする */
export function findIn(list, match) {
  const items = arr(list);
  return items.find((item) => !(item instanceof Expr) && match(item)) ?? items.find((item) => item instanceof Expr);
}

/** 1 つのブロック。式は中身が読めないので、ブロックごと未確定のまま残す */
export const block = (tree, read = toAttrs) => (tree == null ? undefined : tree instanceof Expr ? tree : [read(tree)]);

/** ブロックの列。式は列ごとでも項目ごとでも未確定のまま残す */
export function blocks(list, read = toAttrs) {
  return list instanceof Expr ? list : arr(list).map((item) => (item instanceof Expr ? item : read(item)));
}

/** ほかの属性に展開するオブジェクト。式は中身が読めないので、names のすべてを同じ式にする */
export function attrsOf(tree, names, read = toAttrs) {
  if (tree instanceof Expr) return Object.fromEntries(names.map((name) => [name, tree]));
  return tree == null ? {} : read(tree);
}

/** 確定する値に関数を当てる。確定しなければそのまま */
export function mapValue(tree, fn) {
  if (tree instanceof Expr) return tree.known ? new Expr({ ...tree, value: fn(tree.value), text: undefined }) : tree;
  return tree === undefined ? undefined : fn(tree);
}

const isPascal = (key) => /^[A-Z][A-Za-z0-9]*[a-z0-9][A-Za-z0-9]*$/.test(key) || /^[A-Z][A-Z0-9]*$/.test(key);

function valueOf(value, attr) {
  if (value instanceof Expr) return mapValue(value, (v) => coerceScalar(v, attr));
  if (Array.isArray(value)) return value.map((item) => (isObject(item) ? toAttrs(item) : valueOf(item, attr)));
  if (isObject(value)) return Object.keys(value).every(isPascal) ? [toAttrs(value)] : value;
  return coerceScalar(value, attr);
}

/** [{ Key, Value }] → { key: value } */
export function tagsOf(tags) {
  if (!Array.isArray(tags)) return tags;
  return Object.fromEntries(tags.filter((t) => isObject(t) && typeof t.Key === 'string').map((t) => [t.Key, t.Value]));
}

/** Properties の既定の変換。rename に無い属性は snake_case にする */
export function toAttrs(props, rename = {}) {
  return Object.fromEntries(
    Object.entries(isObject(props) ? props : {}).map(([key, value]) => {
      if (TAG_PROPERTIES.has(key)) return ['tags', tagsOf(value)];
      const attr = rename[key] ?? snake(key);
      return [attr, JSON_PROPERTIES.has(key) ? jsonOf(value) : valueOf(value, attr)];
    }),
  );
}

/** ブロックの列（[{ Id: ... }] → [{ id: ... }]） */
export const toBlocks = (list, rename) => arr(list).map((item) => (isObject(item) ? toAttrs(item, rename) : item));

/** undefined の属性を落とす */
export const defined = (attrs) => Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== undefined));

/** 全体で 1 つの式にする属性。ルールの列のように、ブロックごとに式が分かれない形（Terraform の「ブロックに見える属性」と同じ） */
export class Whole {
  constructor(tree) {
    this.tree = tree;
  }
}

/** 式の葉。Export の名前の部分一致で選んだ参照は、推定の印を付ける */
function leaf(value, tree) {
  const { refs, inferred } = summarize(tree);
  return refs.length ? { references: refs, ...(inferred ? { inferred } : {}) } : { constant_value: value };
}

const scalarList = (list) => list.every((item) => !isObject(item));

/** 伏せる値は型によらず文字列にする。plan の sensitive と同じく、文字列だけがコード片から伏せられる。真偽値は秘密にならない */
const hiddenValue = (value) => (typeof value === 'number' ? String(value) : value);

/**
 * 木を { value, expression, unknown, sensitive } に分ける
 * @param {boolean} hidden 上の属性が伏せる属性で、木の全体を伏せる
 */
function decompose(tree, type, attr, hidden = false) {
  const secret = hidden || isSensitive(type, attr);
  if (tree instanceof Whole) {
    const inner = decompose(tree.tree, type, attr, hidden);
    return { ...inner, expression: leaf(inner.value, tree.tree) };
  }
  if (tree instanceof Expr) {
    if (!tree.known) return { expression: leaf(undefined, tree), unknown: true };
    const hide = tree.secret || secret;
    const value = hide ? hiddenValue(tree.value) : tree.value;
    return { value, expression: leaf(value, tree), sensitive: hide ? true : undefined };
  }
  if (Array.isArray(tree)) {
    const parts = tree.map((item) => decompose(item, type, attr, hidden));
    const value = parts.map((p) => p.value ?? null);
    const unknown = parts.length && parts.every((p) => p.unknown === true) ? true : parts.some((p) => p.unknown) ? parts.map((p) => p.unknown ?? false) : undefined;
    const sensitive = parts.some((p) => p.sensitive) ? parts.map((p) => p.sensitive ?? false) : undefined;
    return {
      ...(unknown === true ? {} : { value }),
      expression: scalarList(tree) ? leaf(value, tree) : parts.map((p) => p.expression),
      unknown,
      sensitive,
    };
  }
  if (isObject(tree)) {
    const entries = Object.entries(tree).map(([key, item]) => [key, decompose(item, type, key, secret)]);
    const pick = (field) => {
      const picked = entries.filter(([, p]) => p[field] !== undefined).map(([key, p]) => [key, p[field]]);
      return picked.length ? Object.fromEntries(picked) : undefined;
    };
    return { value: pick('value') ?? {}, expression: pick('expression') ?? {}, unknown: pick('unknown'), sensitive: pick('sensitive') };
  }
  const hide = secret && typeof tree !== 'boolean' && tree != null;
  const value = hide ? hiddenValue(tree) : tree;
  return { value, expression: { constant_value: value }, sensitive: hide ? true : undefined };
}

/** Terraform の属性の木を、中間形のリソースにする */
export function toResource({ type, name, attrs, providerKey, conditional }) {
  const { value, expression, unknown, sensitive } = decompose(defined(attrs), type);
  return { type, name, providerKey, conditional, values: value, expressions: expression, ...(unknown ? { unknown } : {}), ...(sensitive ? { sensitive } : {}) };
}
