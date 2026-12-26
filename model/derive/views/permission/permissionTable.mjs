import { actionLabel } from '../../../labels.mjs';
import { ANY_TARGET, EXTERNAL, PRESET, PRINCIPAL } from '../../../schema.mjs';
import { isBaselineAction, principalOf } from '../../display.mjs';
import { isScopeId, isUnknownScopeId, scopeNodeId } from '../../nodes/ids.mjs';

const NO_GRANT = 'なし';
const UNREAD_DENY = '内容不明の拒否';
const CONDITIONAL = '条件付き';
const ALL_TARGETS = 'すべてのリソース';
const UNKNOWN_TARGET = '不明';
const GRANT_KINDS = new Set(['allow', 'preset', 'allow-broad', 'allow-unclear']);
const OPERATION_LABEL = Object.freeze({ all: 'すべて', permission: '権限変更', write: '書き込み', invoke: '実行', read: '読み取り', unknown: '不明' });
const OPERATION_ORDER = Object.keys(OPERATION_LABEL);

function spelledOutGrants(edges) {
  return new Set(edges.filter((e) => e.kind === 'allow-broad' && e.actions.length === 0).flatMap((e) => e.via));
}

function policyOf(r, { policyName, policyUrl }) {
  const { policy, builtin } = r.detail;
  const [first, ...rest] = r.evidence ?? [];
  const official = (name) => ({ name, builtin: true, url: policyUrl(name, first?.address) });
  if (policy) return policy.builtin ? official(policy.name) : { name: policy.name, address: policy.address };
  if (r.to && PRESET.matches(r.to)) return builtin ? official(PRESET.valueOf(r.to)) : { name: PRESET.valueOf(r.to), builtin: false };
  if (!first?.address) return null;
  return { name: policyName(first.address), address: first.address, ...(rest.length ? { document: rest.at(-1).address } : {}) };
}

const exclusionNames = (excluded, nameOf) => [...new Set(excluded.flatMap(({ value, targets }) => (targets.length ? targets.map(nameOf) : [value])))];

function commonExclusions(relations) {
  const [first = [], ...rest] = relations.map((r) => r.detail.excludedTargets ?? []);
  return first.filter((x) => rest.every((list) => list.some((y) => y.value === x.value)));
}

function operationLabels(relations, actions, purposesOf) {
  const excluded = relations.flatMap((r) => r.detail.excludedActions ?? []);
  const others = relations.filter((r) => !r.detail.excludedActions?.length);
  if (excluded.length) return [...(others.length ? namedOperations(others, actions, purposesOf) : []), `${actionLabel(excluded)} 以外`];
  return namedOperations(relations, actions, purposesOf);
}

function namedOperations(relations, actions, purposesOf) {
  const details = relations.map((r) => r.detail);
  const purposes = relations.flatMap((r) => (r.to && PRESET.matches(r.to) && r.detail.access === 'service' ? purposesOf(PRESET.valueOf(r.to), r.evidence?.[0]?.address) : []));
  if (purposes.length) return purposes;
  const operations = (actions.length ? actions.map((a) => details.map((d) => d.operations?.[a]).find(Boolean) ?? 'unknown') : details.map((d) => d.operation ?? d.access ?? 'unknown')).flatMap((op) => op.split('+'));
  const labels = OPERATION_ORDER.filter((key) => operations.includes(key)).map((key) => OPERATION_LABEL[key]);
  return labels.length ? labels : [OPERATION_LABEL.unknown];
}

function trustee(name, holderType) {
  const { kind, icon, trusted } = principalOf(name, holderType);
  const { service: _service, ...called } = trusted ?? {};
  return { name, kind, ...called, icon };
}

function denyLabel(deny, nameOf) {
  if (deny.unread) return UNREAD_DENY;
  const excepted = exclusionNames(deny.excludedTargets ?? [], nameOf);
  const scope = excepted.length ? `${excepted.join(', ')} 以外` : deny.to === ANY_TARGET ? ALL_TARGETS : nameOf(deny.to);
  const operations = deny.actions.length ? actionLabel(deny.actions) : deny.excludedActions?.length ? `${actionLabel(deny.excludedActions)} 以外` : '';
  const kind = deny.partial ? '一部の相手への拒否' : deny.conditional ? '条件付きの拒否' : '拒否';
  return [kind, operations, scope].filter(Boolean).join(' ');
}

const isBaselineOnly = (r, holderType) => r.to === ANY_TARGET && r.detail.actions.length > 0 && r.detail.actions.every((a) => isBaselineAction(a, holderType));

export function permissionTable(view, { kindOf, relationOf, trustedBy, typeOf = () => undefined, serviceOf, baselineOf, grants: grantRelations = [], resourceIds = [], assumable = () => true, nameOf = (id) => id, policyName = (id) => id, policyUrl = () => undefined, purposesOf = () => [] }) {
  const assumed = Map.groupBy(view.edges.filter((e) => e.kind === 'runs-as'), (e) => e.target);
  const sourcesOf = (role) => {
    const users = assumed.get(role)?.map((e) => ({ id: e.source, kind: kindOf(e.source) })) ?? [];
    const usedServices = new Set(users.map((u) => serviceOf(u.id)));
    const others = trustedBy(role).filter((name) => !usedServices.has(principalOf(name, typeOf(role)).trusted?.service)).map((name) => trustee(name, typeOf(role)));
    const sources = [...users, ...others];
    return sources.length || assumable(role) ? sources : [{ id: role, kind: kindOf(role) }];
  };
  const spelled = spelledOutGrants(view.edges);
  const isGrant = (e) => GRANT_KINDS.has(e.kind) && !(e.kind === 'preset' && e.via.some((id) => spelled.has(id)));
  const relationsOf = (via) => via.flatMap((id) => relationOf(id) ?? []);
  const policies = (relations) => [...new Map(relations.flatMap((r) => policyOf(r, { policyName, policyUrl }) ?? []).map((p) => [p.address ?? p.name, p])).values()];
  const row = (e, role, sources) => {
    const relations = relationsOf(e.via);
    const serviceOperation = relations.some((r) => r.detail.access === 'service');
    const unclear = Boolean(e.target && isUnknownScopeId(e.target));
    const opaque = unclear || (!serviceOperation && !(e.target && isScopeId(e.target)) && relations.some((r) => r.detail.scope?.targets === 'unknown'));
    const unclearLabel = unclear ? { targetLabel: relations.every((r) => r.detail.scope?.targets === 'all') ? ALL_TARGETS : UNKNOWN_TARGET } : {};
    const excepted = commonExclusions(relations);
    const restrictions = [...new Set(relations.flatMap((r) => r.detail.denies ?? []).map((d) => denyLabel(d, nameOf)))];
    return { id: e.id, via: e.via, role, sources, target: e.target, targetKind: kindOf(e.target), operations: operationLabels(relations, e.actions, purposesOf), policies: policies(relations), ...(excepted.length ? { except: exclusionNames(excepted, nameOf) } : {}), ...(restrictions.length ? { denies: restrictions } : {}), ...(relations.some((r) => r.detail.conditional) ? { qualifier: CONDITIONAL } : {}), ...(serviceOperation ? { targetLabel: UNKNOWN_TARGET } : {}), ...unclearLabel, ...(opaque ? { opaque } : {}), operationsInferred: relations.some((r) => r.detail.operationsBasis === 'inferred'), serviceOperation, actions: e.actions, basis: e.basis };
  };
  const grants = view.edges.filter(isGrant).map((e) => row(e, e.source, sourcesOf(e.source)));
  const drawn = new Set(view.edges.filter(isGrant).flatMap((e) => e.via));
  const targetLabelOf = (r) => (r.to !== ANY_TARGET ? (EXTERNAL.matches(r.to) ? EXTERNAL.valueOf(r.to) : nameOf(r.to)) : r.detail.scope.targets === 'unknown' ? UNKNOWN_TARGET : ALL_TARGETS);
  const undrawn = grantRelations.filter((r) => !drawn.has(r.id) && !isBaselineOnly(r, typeOf(r.from))).map((r) => ({
    ...row({ id: `grant:${r.id}`, via: [r.id], actions: r.detail.actions, basis: r.basis }, r.from, sourcesOf(r.from)),
    target: null,
    targetKind: null,
    targetLabel: targetLabelOf(r),
    ...(r.to !== ANY_TARGET ? { outside: true } : { opaque: true }),
  }));
  const directSource = (id, holder) => (PRINCIPAL.matches(id) ? trustee(PRINCIPAL.valueOf(id), typeOf(holder)) : { id, kind: kindOf(id) });
  const direct = view.edges.filter((e) => e.kind === 'resource-policy').map((e) => row(e, null, [directSource(e.source, e.target)]));
  const granted = new Set([...grants, ...undrawn].map((r) => r.role));
  const basics = [...new Set([...assumed.keys(), ...granted])].flatMap((role) => {
    const { purposes, via } = baselineOf(role);
    if (purposes.length === 0 && granted.has(role)) return [];
    return [{ id: `role:${role}`, via, role, sources: sourcesOf(role), target: null, targetKind: null, serviceOperation: true, targetLabel: purposes.length ? ALL_TARGETS : NO_GRANT, operations: purposes.length ? purposes : [NO_GRANT], policies: policies(relationsOf(via)), actions: [], basis: 'declared' }];
  });
  const rows = [...grants, ...undrawn, ...basics, ...direct];

  const targets = new Set(rows.map((r) => r.target));
  const scopesOf = (id) => [scopeNodeId(serviceOf(id)), scopeNodeId('*')].filter((scope) => scope !== id && targets.has(scope));
  const scopes = Object.fromEntries([...new Set([...targets, ...resourceIds])].filter(Boolean).map((id) => [id, scopesOf(id)]).filter(([, list]) => list.length));
  return { rows, scopes, resources: resourceIds };
}
