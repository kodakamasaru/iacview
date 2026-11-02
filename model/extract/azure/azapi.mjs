// 抽出（Azure）: azapi_resource を、同じ実体の azurerm の種類に読み替える。type は ARM の種類、body は ARM の本体なので、ARM の入口と同じ読み替えを使う。
// 表に無い種類はそのまま残り、未対応の件数に出る。式は body の全体で 1 つなので、body の読めない値はどれも body の全体の参照を持つ。
// 分解（NSG の関連付けなど）はしない。読み手は本体の属性（network_security_group_id など）も読む。
import { allRefsOf } from '../plan.mjs';
import { attributesOf } from '../iac/arm/attributes.mjs';
import { Open, Reference } from '../iac/arm/expressions.mjs';
import { roleAttrs, splitter, TARGET_ATTRS } from '../iac/arm/resources.mjs';
import { isContainer, rowOf } from './arm-types.mjs';

const AZAPI = 'azapi_resource';
const ASSIGNMENT = 'azurerm_role_assignment';
const RESOURCE_GROUP = 'azurerm_resource_group';
const GROUP_IN_ID = /\/resourceGroups\/([^/]+)/i;
const COMMON_ATTRS = ['name', 'location', 'tags', 'identity'];

/** 値と after_unknown を、未確定の位置が Open の木にする。null は書かれていないのと同じ */
function bodyTree(value, mask, open) {
  if (mask === true) return open;
  if (Array.isArray(value)) return value.map((item, i) => bodyTree(item, mask?.[i], open));
  if (value == null || typeof value !== 'object') return value ?? (mask ? bodyTree({}, mask, open) : undefined);
  return Object.fromEntries([...new Set([...Object.keys(value), ...Object.keys(mask ?? {})])].map((key) => [key, bodyTree(value[key], mask?.[key], open)]).filter(([, item]) => item !== undefined));
}

/** 古い azapi の body は JSON の文字列 */
function parsedBody(body) {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** body の読めない値。参照があれば Reference と同じく、指す先が決まっている */
const openOf = (refs) => (refs.length ? Object.assign(new Reference({ text: AZAPI }), { refs }) : new Open(AZAPI));

/** 入口の式の形を、解決済みの式にする */
function resolvedExpr(expr) {
  if (Array.isArray(expr)) return expr.map(resolvedExpr);
  if (expr == null || typeof expr !== 'object' || 'constant_value' in expr) return expr;
  if (expr.references) return { resolved: expr.references.map((ref) => ref.replace(/\.id$/, '')) };
  return Object.fromEntries(Object.entries(expr).map(([key, value]) => [key, resolvedExpr(value)]));
}

/** parent_id が親の属性になる。名前で親を指す種類は名前にする */
function parentAttrs(r, row, type, index) {
  const parents = allRefsOf(r.expressions.parent_id, index).map((a) => index.get(a));
  const id = typeof r.values.parent_id === 'string' ? r.values.parent_id : undefined;
  const group = id?.match(GROUP_IN_ID)?.[1] ?? parents.find((p) => p.type === RESOURCE_GROUP || String(p.values.type).startsWith('Microsoft.Resources/resourceGroups'))?.values.name;
  const attr = TARGET_ATTRS[type] ?? row.parent;
  const byName = row.parent?.endsWith('_name');
  const value = byName ? (id?.split('/').at(-1) ?? parents[0]?.values.name) : id;
  return {
    values: { ...(group ? { resource_group_name: group } : {}), ...(attr && value !== undefined ? { [attr]: value } : {}) },
    expressions: { ...(group && !id ? { resource_group_name: r.expressions.parent_id } : {}), ...(attr ? { [attr]: r.expressions.parent_id } : {}) },
    unknown: attr && r.unknown.parent_id === true && !byName ? { [attr]: true } : {},
  };
}

function converted(r, index) {
  const armType = String(r.values.type).split('@')[0];
  const row = rowOf(armType);
  if (r.mode !== 'managed' || !row || isContainer(armType)) return r;
  const open = openOf(allRefsOf(r.expressions.body, index));
  const body = r.unknown.body === true ? open : bodyTree(parsedBody(r.values.body), r.unknown.body, open);
  const { properties = {}, kind, sku } = body instanceof Open ? { properties: body, kind: body, sku: body } : (body ?? {});
  const type = typeof row.type === 'function' ? row.type({ properties, kind, sku }) : row.type;
  const attrs = type === ASSIGNMENT ? roleAttrs({ properties }, new Set()) : attributesOf(type, { properties, kind, sku });
  const split = splitter((value) => value.refs, (address) => address, { type, conditional: r.conditional })(attrs);
  const parent = parentAttrs(r, row, type, index);
  const common = (tree) => Object.fromEntries(COMMON_ATTRS.filter((attr) => tree?.[attr] !== undefined).map((attr) => [attr, tree[attr]]));
  const { shown: _, ...rest } = r;
  return {
    ...rest,
    type,
    values: { ...split.value, ...common(r.values), ...parent.values },
    expressions: { ...resolvedExpr(split.expr), ...common(r.expressions), ...parent.expressions },
    unknown: { ...split.unknown, ...common(r.unknown), ...parent.unknown },
  };
}

/** @returns {Map<string, object>} azapi_resource を azurerm の種類に読み替えた index */
export function withAzapiResources(index) {
  if (![...index.values()].some((r) => r.type === AZAPI)) return index;
  return new Map([...index].map(([address, r]) => [address, r.type === AZAPI ? Object.freeze(converted(r, index)) : r]));
}
