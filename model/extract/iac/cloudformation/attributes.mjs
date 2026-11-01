// 入口（CloudFormation）: Properties を Terraform の属性の形にする、種類によらない規則。
//   既定は PascalCase → snake_case、ネストはブロック（1 要素の配列）、Tags は map
//   中間形の values / expressions / unknown / sensitive への分解もここで行う
import { Expr, jsonOf, knownExpr, summarize } from './intrinsics.mjs';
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
const SENSITIVE_ATTRS = new Set(['auth_token', 'master_password', 'master_user_password', 'password', 'secret_string']);

const coerceScalar = (value, attr) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return NUMERIC_ATTRS.has(attr) && typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
};

/** 確定する値に関数を当てる。確定しなければそのまま */
export function mapValue(tree, fn) {
  if (tree instanceof Expr) return tree.known ? knownExpr(fn(tree.value), tree.refs, tree.secret) : tree;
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
    Object.entries(props).map(([key, value]) => {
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

const leaf = (value, refs) => (refs.length ? { references: refs } : { constant_value: value });

const scalarList = (list) => list.every((item) => !isObject(item));

/** 木を { value, expression, unknown, sensitive } に分ける */
function decompose(tree, attr) {
  if (tree instanceof Whole) {
    const inner = decompose(tree.tree, attr);
    return { ...inner, expression: leaf(inner.value, summarize(tree.tree).refs) };
  }
  if (tree instanceof Expr) {
    const sensitive = (tree.secret || SENSITIVE_ATTRS.has(attr)) && tree.known ? true : undefined;
    return tree.known ? { value: tree.value, expression: leaf(tree.value, tree.refs), sensitive } : { expression: leaf(undefined, tree.refs), unknown: true };
  }
  if (Array.isArray(tree)) {
    const parts = tree.map((item) => decompose(item, attr));
    const value = parts.map((p) => p.value ?? null);
    const unknown = parts.length && parts.every((p) => p.unknown === true) ? true : parts.some((p) => p.unknown) ? parts.map((p) => p.unknown ?? false) : undefined;
    const sensitive = parts.some((p) => p.sensitive) ? parts.map((p) => p.sensitive ?? false) : undefined;
    return {
      ...(unknown === true ? {} : { value }),
      expression: scalarList(tree) ? leaf(value, summarize(tree).refs) : parts.map((p) => p.expression),
      unknown,
      sensitive,
    };
  }
  if (isObject(tree)) {
    const entries = Object.entries(tree).map(([key, item]) => [key, decompose(item, key)]);
    const pick = (field) => {
      const picked = entries.filter(([, p]) => p[field] !== undefined).map(([key, p]) => [key, p[field]]);
      return picked.length ? Object.fromEntries(picked) : undefined;
    };
    return { value: pick('value') ?? {}, expression: pick('expression') ?? {}, unknown: pick('unknown'), sensitive: pick('sensitive') };
  }
  return { value: tree, expression: { constant_value: tree }, sensitive: SENSITIVE_ATTRS.has(attr) && typeof tree === 'string' ? true : undefined };
}

/** Terraform の属性の木を、中間形のリソースにする */
export function toResource({ type, name, attrs, providerKey }) {
  const { value, expression, unknown, sensitive } = decompose(defined(attrs));
  return { type, name, providerKey, values: value, expressions: expression, ...(unknown ? { unknown } : {}), ...(sensitive ? { sensitive } : {}) };
}
