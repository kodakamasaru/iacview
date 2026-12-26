import { ANY_TARGET, PRESET } from '../../../../model/schema.mjs';

const isWild = (action) => /[*?]/.test(action);
const patternOf = (action) => new RegExp(`^${action.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
const serviceOf = (action) => action.split(':')[0].toLowerCase();

function overlaps(a, b) {
  if (isWild(a) && isWild(b)) return a === '*' || b === '*' || serviceOf(a) === serviceOf(b);
  return patternOf(a).test(b) || patternOf(b).test(a);
}

function deniesAction({ actions, excludedActions }, action) {
  if (excludedActions.length) return !excludedActions.some((x) => patternOf(x).test(action));
  return actions.some((a) => overlaps(a, action));
}

function denyApplies(deny, grant) {
  const onTarget = deny.to === ANY_TARGET || grant.to === ANY_TARGET || grant.to === deny.to || PRESET.matches(grant.to);
  if (!onTarget) return false;
  if (deny.unread || (deny.actions.length === 0 && deny.excludedActions.length === 0)) return true;
  return grant.detail.actions.length === 0 || grant.detail.actions.some((action) => deniesAction(deny, action));
}

export function withDenies(grants, denies, resourceDenies, groupsOf) {
  const byOwner = Map.groupBy(denies, (d) => d.from);
  return grants.map((grant) => {
    const ownDenies = [grant.from, ...groupsOf(grant.from)].flatMap((id) => byOwner.get(id) ?? []);
    const applicable = [...ownDenies.filter((d) => denyApplies({ to: d.to, ...d.detail }, grant)), ...resourceDenies.filter((d) => d.to === grant.to && denyApplies({ to: d.to, ...d.detail }, grant))];
    return applicable.length ? { ...grant, detail: { ...grant.detail, denies: applicable.map((d) => ({ to: d.to, ...d.detail })) } } : grant;
  });
}
