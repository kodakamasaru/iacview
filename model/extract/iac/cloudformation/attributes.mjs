import { readFileSync } from 'node:fs';
import { Expr, jsonOf, summarize } from './intrinsics.mjs';
import { snake } from './types.mjs';

export const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
export const isObject = (v) => v != null && typeof v === 'object' && !(v instanceof Expr) && !Array.isArray(v);

const JSON_PROPERTIES = new Set([
  'AccessPolicies', 'AccessPolicy', 'AssumeRolePolicyDocument', 'DeliveryPolicy', 'EventPattern', 'FileSystemPolicy', 'FilterPolicy', 'InputParameters',
  'KeyPolicy', 'PolicyDocument', 'PolicyText', 'RedriveAllowPolicy', 'RedrivePolicy', 'RepositoryPolicyText', 'ResourcePolicy', 'ResourcePolicyDocument',
]);
const NUMERIC_ATTRS = new Set([
  'allocated_storage', 'backup_retention_period', 'batch_size', 'delay_seconds', 'desired_count', 'from_port', 'health_check_grace_period_seconds', 'iops', 'max_allocated_storage',
  'max_message_size', 'memory_size', 'message_retention_seconds', 'port', 'read_capacity', 'receive_wait_time_seconds', 'retention_in_days', 'shard_count', 'timeout', 'to_port', 'ttl',
  'visibility_timeout_seconds', 'write_capacity',
]);
const TAG_PROPERTIES = new Set(['Tags', 'FileSystemTags', 'HostedZoneTags']);
const SENSITIVE_IN_PROVIDER_SCHEMA = JSON.parse(readFileSync(new URL('./sensitive-attributes.json', import.meta.url), 'utf8'));
const SENSITIVE_IN_SEPARATE_TERRAFORM_RESOURCE = Object.freeze({
  aws_secretsmanager_secret: ['secret_string', 'generate_secret_string'],
});
const SENSITIVE_OF_TYPE = { ...SENSITIVE_IN_PROVIDER_SCHEMA, ...SENSITIVE_IN_SEPARATE_TERRAFORM_RESOURCE };
export const isSensitive = (type, attr) => Boolean(SENSITIVE_OF_TYPE[type]?.includes(attr));

const coerceScalar = (value, attr) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return NUMERIC_ATTRS.has(attr) && typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
};

export const at = (tree, ...path) => path.reduce((node, key) => (node instanceof Expr ? node : node?.[key]), tree);

export function findIn(list, match) {
  const items = arr(list);
  return items.find((item) => !(item instanceof Expr) && match(item)) ?? items.find((item) => item instanceof Expr);
}

export const block = (tree, read = toAttrs) => (tree == null ? undefined : tree instanceof Expr ? tree : [read(tree)]);

export function blocks(list, read = toAttrs) {
  return list instanceof Expr ? list : arr(list).map((item) => (item instanceof Expr ? item : read(item)));
}

export function attrsOf(tree, names, read = toAttrs) {
  if (tree instanceof Expr) return Object.fromEntries(names.map((name) => [name, tree]));
  return tree == null ? {} : read(tree);
}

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

function tagsOf(tags) {
  if (!Array.isArray(tags)) return tags;
  return Object.fromEntries(tags.filter((t) => isObject(t) && typeof t.Key === 'string').map((t) => [t.Key, t.Value]));
}

export function toAttrs(props, rename = {}) {
  return Object.fromEntries(
    Object.entries(isObject(props) ? props : {}).map(([key, value]) => {
      if (TAG_PROPERTIES.has(key)) return ['tags', tagsOf(value)];
      const attr = rename[key] ?? snake(key);
      return [attr, JSON_PROPERTIES.has(key) ? jsonOf(value) : valueOf(value, attr)];
    }),
  );
}

export const toBlocks = (list, rename) => arr(list).map((item) => (isObject(item) ? toAttrs(item, rename) : item));

export const defined = (attrs) => Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== undefined));

export class Whole {
  constructor(tree) {
    this.tree = tree;
  }
}

function leaf(value, tree) {
  const { refs, inferred } = summarize(tree);
  return refs.length ? { references: refs, ...(inferred ? { inferred } : {}) } : { constant_value: value };
}

const scalarList = (list) => list.every((item) => !isObject(item));

const hiddenValue = (value) => (typeof value === 'number' ? String(value) : value);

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

export function toResource({ type, name, attrs, providerKey, conditional }) {
  const { value, expression, unknown, sensitive } = decompose(defined(attrs), type);
  return { type, name, providerKey, conditional, values: value, expressions: expression, ...(unknown ? { unknown } : {}), ...(sensitive ? { sensitive } : {}) };
}
