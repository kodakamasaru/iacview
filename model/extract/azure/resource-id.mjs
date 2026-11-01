// 抽出（Azure の ID）: 別のリソースを指す属性を読む。指し方は参照、ID の文字列、同じリソースグループの名前の 3 つ。
// ID は大文字と小文字を区別しない。名前や ID の形だけでは確定にせず、比べられなければ null（読めない）を返す。
import { allRefsOf, exprAt, refsOf, sameStack, UNKNOWN, valueAt } from '../plan.mjs';
import { rowOf as armRowOf } from './arm-types.mjs';

const RESOURCE_ID = /^\/subscriptions\/[^/]+(?:\/resourceGroups\/([^/]+))?\/providers\/(.+)$/i;

export const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

/** ID の文字列を、リソースグループ、種類、名前に分ける。子のリソースは親の名前も持つ */
export function parseResourceId(text) {
  const [, group, path] = text.match(RESOURCE_ID) ?? [];
  const [namespace, ...parts] = path?.split('/') ?? [];
  if (!parts.length || parts.length % 2) return null;
  const types = parts.filter((_, i) => i % 2 === 0);
  return { group, type: [namespace, ...types].join('/'), name: parts.at(-1), isChild: types.length > 1 };
}

/**
 * ID がこのリソースを指すか。名前、リソースグループ、種類まで比べる
 * @returns {boolean|null} 名前は一致したが、リソースグループか種類を比べられなければ null
 */
export function matchesId(r, { group, type, name, isChild }) {
  if (typeof r.values.name !== 'string' || !sameText(r.values.name, name)) return false;
  const ownGroup = r.values.resource_group_name;
  if (group && typeof ownGroup === 'string' && !sameText(ownGroup, group)) return false;
  const expected = armRowOf(type)?.type;
  if (typeof expected === 'string' && expected !== r.type) return false;
  return group && typeof ownGroup === 'string' && typeof expected === 'string' && !isChild ? true : null;
}

/** ID の文字列がこのリソースを指すか。名前が違えば別のリソースで、名前だけが合うものは読めない */
export function idPointsAt(text, target) {
  if (typeof target.values.id === 'string' && sameText(target.values.id, text)) return true;
  const id = parseResourceId(text);
  if (!id) return null;
  if (typeof target.values.name === 'string' && !sameText(target.values.name, id.name)) return false;
  return matchesId(target, id) === true ? true : null;
}

/** 名前の文字列がこのリソースを指すか。名前はスタックとリソースグループの中でだけ一意 */
function namePointsAt(text, holder, target) {
  const name = valueAt(target, 'name');
  if (!sameStack(holder, target) || (name !== UNKNOWN && name !== text)) return false;
  const groups = [holder, target].map((r) => valueAt(r, 'resource_group_name'));
  if (name === UNKNOWN || groups.includes(UNKNOWN)) return null;
  return groups[0] === groups[1];
}

/**
 * holder の attr が target を指すか
 * @returns {boolean|null} 値が読めず、どのリソースを指すか分からなければ null
 */
export function pointsAt(holder, attr, target, index) {
  if (allRefsOf(holder.expressions, index).includes(target.address)) return true;
  if (refsOf(exprAt(holder.expressions, attr), index).some((a) => index.get(a).type === target.type)) return false;
  const value = valueAt(holder, attr);
  if (typeof value !== 'string' || value === '') return sameStack(holder, target) ? null : false;
  return value.startsWith('/') ? idPointsAt(value, target) : namePointsAt(value, holder, target);
}
