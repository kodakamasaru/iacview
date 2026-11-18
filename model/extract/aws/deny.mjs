// 抽出（AWS の Deny）: どの許可に Deny が効くかもしれないかを解決する。条件が読めないので、許可は消さず detail.denies に添える
import { ANY_TARGET, PRESET } from '../../schema.mjs';

const isWild = (action) => /[*?]/.test(action);
const patternOf = (action) => new RegExp(`^${action.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
const serviceOf = (action) => action.split(':')[0].toLowerCase();

/** 2 つの操作の形が重なるかもしれないか。両方にワイルドカードがあるときは、サービスで比べる */
function overlaps(a, b) {
  if (isWild(a) && isWild(b)) return a === '*' || b === '*' || serviceOf(a) === serviceOf(b);
  return patternOf(a).test(b) || patternOf(b).test(a);
}

/** Deny が操作に効くか。NotAction は除く操作に含まれないものすべて */
function deniesAction({ actions, excludedActions }, action) {
  if (excludedActions.length) return !excludedActions.some((x) => patternOf(x).test(action));
  return actions.some((a) => overlaps(a, action));
}

/** 許可に効くかもしれない Deny か */
export function denyApplies(deny, grant) {
  const onTarget = deny.to === ANY_TARGET || grant.to === ANY_TARGET || grant.to === deny.to || PRESET.matches(grant.to);
  if (!onTarget) return false;
  if (deny.unread || (deny.actions.length === 0 && deny.excludedActions.length === 0)) return true;
  return grant.detail.actions.length === 0 || grant.detail.actions.some((action) => deniesAction(deny, action));
}

/**
 * 許可の関係に、効くかもしれない Deny を添える
 * @param {object[]} grants 許可の関係
 * @param {object[]} denies { from, to, detail } 主体の Deny。from はロール、ユーザー、グループ
 * @param {object[]} resourceDenies { to, detail } リソースポリシーの Deny。そのリソースへの許可にだけ添える
 * @param {(identity: string) => string[]} groupsOf 主体の入っているグループ
 */
export function withDenies(grants, denies, resourceDenies, groupsOf) {
  const byOwner = Map.groupBy(denies, (d) => d.from);
  return grants.map((grant) => {
    const ownDenies = [grant.from, ...groupsOf(grant.from)].flatMap((id) => byOwner.get(id) ?? []);
    const applicable = [...ownDenies.filter((d) => denyApplies({ to: d.to, ...d.detail }, grant)), ...resourceDenies.filter((d) => d.to === grant.to && denyApplies({ to: d.to, ...d.detail }, grant))];
    return applicable.length ? { ...grant, detail: { ...grant.detail, denies: applicable.map((d) => ({ to: d.to, ...d.detail })) } } : grant;
  });
}
