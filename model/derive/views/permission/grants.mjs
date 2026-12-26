import { actionLabel } from '../../../labels.mjs';
import { ANY_TARGET, PRESET } from '../../../schema.mjs';
import { joinedBasis } from '../../edges.mjs';
import { baselinePurpose, isBaselineAction } from '../../display.mjs';

const isPreset = (grant) => PRESET.matches(grant.to);

export function baselinePurposes(f, role) {
  const type = f.resource(role)?.type;
  const grants = f.out('grant', role).filter((r) => r.to === ANY_TARGET && r.detail.actions.some((a) => baselinePurpose(a, type)));
  return { purposes: [...new Set(grants.flatMap((r) => r.detail.actions.flatMap((a) => baselinePurpose(a, type) ?? [])))], via: grants.map((r) => r.id) };
}

const isUnknownTarget = (r) => r.detail.scope?.targets === 'unknown';
const isBeyondBaseline = (f, r) => r.to !== ANY_TARGET || r.detail.actions.some((a) => !isBaselineAction(a, f.resource(r.from)?.type));

export function directGrants(f) {
  return f.relations('grant').filter((r) => !isPreset(r) && !isUnknownTarget(r) && isBeyondBaseline(f, r));
}

function scopeLabel({ service, access }) {
  const all = service === '*';
  if (access === 'read') return `${all ? '*' : service}:読み取り`;
  if (access === 'invoke') return `${service}:呼び出し`;
  return `${all ? '*' : service}:*`;
}

function groupedGrants(f, relations) {
  const entries = relations.flatMap((r) =>
    r.detail.actions.filter((a) => !isBaselineAction(a, f.resource(r.from)?.type)).map((action) => ({ role: r.from, service: action === '*' ? '*' : action.split(':')[0], action, relation: r })),
  );
  const groups = Map.groupBy(entries, (e) => `${e.role}|${e.service}`);
  return [...groups.values()].map((group) => {
    const { role, service } = group[0];
    const actions = [...new Set(group.map((e) => e.action))];
    const members = [...new Map(group.map((e) => [e.relation.id, e.relation])).values()];
    return {
      role,
      service,
      access: 'all',
      label: service === '*' ? scopeLabel({ service, access: 'all' }) : actionLabel(actions),
      actions,
      ...joinedBasis(members),
      via: members.map((r) => r.id),
      evidence: members.flatMap((r) => r.evidence),
    };
  });
}

function presetGrants(f) {
  return f
    .relations('grant')
    .filter((r) => isPreset(r) && r.detail.services.length)
    .map((r) => {
      const scope = { service: r.detail.services[0], access: r.detail.access };
      return { role: r.from, service: scope.service, access: scope.access, label: `${scopeLabel(scope)}（${PRESET.valueOf(r.to)}）`, actions: [], ...joinedBasis([r]), via: [r.id], evidence: r.evidence };
    });
}

const isUnread = (r) => isUnknownTarget(r) || r.detail.actions.length === 0;

function unreadActionGrant(r) {
  return { role: r.from, service: '*', access: 'all', label: '（actions 不明）', actions: [], ...joinedBasis([r]), via: [r.id], evidence: r.evidence };
}

export function unclearGrants(f) {
  const unclear = f.relations('grant').filter((r) => !isPreset(r) && r.to === ANY_TARGET && isUnread(r));
  const [unreadActions, unknownTargets] = [unclear.filter((r) => r.detail.actions.length === 0), unclear.filter((r) => r.detail.actions.length > 0 && isBeyondBaseline(f, r))];
  return [...groupedGrants(f, unknownTargets), ...unreadActions.map(unreadActionGrant)];
}

export function broadGrants(f) {
  return [...groupedGrants(f, directGrants(f).filter((r) => r.to === ANY_TARGET)), ...presetGrants(f)];
}

export function unknownPresets(f, role) {
  return f.out('grant', role).filter((r) => isPreset(r) && !r.detail.known).map((r) => PRESET.valueOf(r.to));
}

