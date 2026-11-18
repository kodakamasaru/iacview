// 抽出（権限）: マネージド ID と役割の割り当てを読む。
// システム割り当ての ID はリソースとして書かれないが、Azure AD に実体があるので、本体ごとに 1 つの実体にする。
// role_assignment の scope をリソースに解決して、権限の範囲（all / pattern / listed / unknown）の事実にする。良し悪しは evaluate/ が決める。
import { allRefsOf, referencing, refsOf, resourcesOfType, sameStack, UNKNOWN, valueAt } from '../plan.mjs';
import { withAzapiResources } from './azapi.mjs';
import { displayName, isNodeResource, roleOf } from './catalog.mjs';
import { matchesId, parseResourceId, sameText } from './resource-id.mjs';
import { SERVICE_NODES } from './services.mjs';
import { PRESET } from '../../schema.mjs';

const ASSIGNMENT = 'azurerm_role_assignment';
const ROLE_DEFINITION = 'azurerm_role_definition';
const SYSTEM_IDENTITY = 'azurerm_system_assigned_identity';
const EXTERNAL_PRINCIPAL = 'azurerm_external_principal';
const RESOURCE_GROUP = 'azurerm_resource_group';
// どちらも対象の全リソースに、すべての操作を許可する組み込みロール
const FULL_ROLES = new Set(['Owner', 'Contributor']);
const FULL_ROLE_IDS = Object.freeze({ '8e3af657-a8ff-443c-a75c-2fe8c4bcb635': 'Owner', 'b24988ac-6180-42a0-ab88-20f7382dd24c': 'Contributor' });
const WHOLE_SCOPE_TYPES = new Set(['azurerm_subscription', 'azurerm_management_group']);

const systemIdentityAddress = (address) => `${address}.identity`;

const hasSystemIdentity = (r) => isNodeResource(r) && String(r.values.identity?.[0]?.type ?? '').toLowerCase().includes('systemassigned');

/** 本体の identity の種類が読めず、それでも役割の割り当てが本体の ID を指しているか。指していれば ID はある */
function isUnreadIdentity(r, index) {
  const mask = r.unknown.identity;
  const unread = mask === true || mask?.[0] === true || mask?.[0]?.type === true;
  return unread && isNodeResource(r) && referencing(index, r.address, ASSIGNMENT).some((a) => allRefsOf(a.expressions.principal_id, index).includes(r.address));
}

function syntheticResource({ address, type, values, location }) {
  const [name] = address.split('.').slice(-1);
  return Object.freeze({ address, blockKey: address, modulePath: '', type, name, mode: 'managed', expressions: {}, values, unknown: {}, keyNamed: new Set(), ...(location ? { location } : {}) });
}

/** 図の実体になる権限の主体か */
const isPrincipal = (r) => r.mode === 'managed' && roleOf(r) === 'identity';

/** 割り当ての principal_id が指す主体。本体を指していれば、そのシステム割り当ての ID */
function principalIn(assignment, index) {
  const refs = allRefsOf(assignment.expressions.principal_id, index);
  const candidates = refs.flatMap((a) => (index.has(systemIdentityAddress(a)) ? [systemIdentityAddress(a)] : isPrincipal(index.get(a)) ? [a] : []));
  if (candidates.length) return candidates[0];
  const value = valueAt(assignment, 'principal_id');
  const same = [...index.values()].find((r) => isPrincipal(r) && typeof value === 'string' && [r.values.principal_id, r.values.object_id].includes(value));
  return same?.address ?? null;
}

const externalPrincipalAddress = (assignment) => `${EXTERNAL_PRINCIPAL}.${assignment.address.replaceAll('.', '_')}`;

/** 割り当ての主体。このスタックに無い主体は、外部の実体として残す */
const principalOf = (assignment, index) => principalIn(assignment, index) ?? externalPrincipalAddress(assignment);

function externalPrincipal(assignment, index) {
  const value = valueAt(assignment, 'principal_id');
  const known = typeof value === 'string' && value !== '' ? value : (allRefsOf(assignment.expressions.principal_id, index)[0] ?? assignment.name);
  return syntheticResource({ address: externalPrincipalAddress(assignment), type: EXTERNAL_PRINCIPAL, values: { name: known } });
}

/** 名前や ID を持たないリソースの場所は、参照先（リソースグループ、VNet など）から決まる */
function locations(index) {
  const memo = new Map();
  const locationOf = (r, seen = new Set()) => {
    if (typeof r.values.location === 'string') return r.values.location;
    if (memo.has(r.address)) return memo.get(r.address);
    const parents = allRefsOf(r.expressions, index).filter((a) => !seen.has(a)).map((a) => index.get(a));
    const found = parents.map((p) => locationOf(p, new Set([...seen, r.address]))).find(Boolean) ?? null;
    memo.set(r.address, found);
    return found;
  };
  return locationOf;
}

/** Azure の解釈に使う情報を足す。azapi の読み替えと、書かれていない実体（システム割り当ての ID、スタックの外の主体）と、継承した場所 */
export function withAzureFacts(planned) {
  const index = withAzapiResources(planned);
  const owned = [...index.values()].filter((r) => r.type.startsWith('azurerm_') || r.type.startsWith('azuread_'));
  if (!owned.length) return index;
  const locationOf = locations(index);
  const located = owned.map((r) => [r.address, Object.freeze({ ...r, location: locationOf(r) })]);
  const identities = owned.filter((r) => hasSystemIdentity(r) || isUnreadIdentity(r, index)).map((r) => {
    const address = systemIdentityAddress(r.address);
    return [address, syntheticResource({ address, type: SYSTEM_IDENTITY, values: { name: displayName(r) }, location: locationOf(r) })];
  });
  const withIdentities = new Map([...index, ...located, ...identities]);
  const external = resourcesOfType(withIdentities, ASSIGNMENT).filter((a) => !principalIn(a, withIdentities)).map((a) => [externalPrincipalAddress(a), externalPrincipal(a, withIdentities)]);
  return new Map([...withIdentities, ...external]);
}

/** 処理が使う ID。identity ブロックの種類と、AKS のノードが使う kubelet_identity */
export function identityBindings(nodes, index) {
  return nodes.flatMap((r) => {
    const system = index.has(systemIdentityAddress(r.address)) ? [systemIdentityAddress(r.address)] : [];
    const assigned = [...allRefsOf(r.expressions.identity, index), ...allRefsOf(r.expressions.kubelet_identity, index)].filter((a) => index.get(a).type === 'azurerm_user_assigned_identity');
    return [...new Set([...system, ...assigned])].map((identity) => ({ compute: r.address, identity, as: identity === system[0] ? 'システム割り当て ID' : 'マネージド ID' }));
  });
}

const isAllAction = (action) => action === '*' || /^[^/]+\/\*$/.test(action);

/** 書かれた操作の範囲。all は * と Microsoft.Storage/*、pattern はそれより狭い * を含むもの */
function scopeOfActions(actions) {
  if (!actions.length) return 'unknown';
  if (actions.some(isAllAction)) return 'all';
  return actions.some((a) => a.includes('*')) ? 'pattern' : 'listed';
}

/** ロールの名前と操作。組み込みロールの中身は plan に無いので、言えるのは Owner と Contributor だけ */
function roleIn(assignment, index) {
  const definition = refsOf(assignment.expressions.role_definition_id, index).map((a) => index.get(a)).find((r) => r.type === ROLE_DEFINITION);
  if (definition) {
    const permissions = definition.values.permissions ?? [];
    const actions = permissions.flatMap((p) => [...(p.actions ?? []), ...(p.data_actions ?? [])]);
    return { name: definition.values.name ?? definition.name, address: definition.address, actions, level: scopeOfActions(actions) };
  }
  const id = valueAt(assignment, 'role_definition_id');
  const byId = typeof id === 'string' ? FULL_ROLE_IDS[id.split('/').at(-1)] : undefined;
  const value = valueAt(assignment, 'role_definition_name');
  const name = byId ?? (typeof value === 'string' ? value : (typeof id === 'string' ? id.split('/').at(-1) : '不明なロール'));
  return { name, actions: [name], level: FULL_ROLES.has(name) ? 'all' : 'unknown' };
}

/** ノードでない入れ物（コンテナなど）は、それを持つノードに読み替える */
function ownerNodes(address, index) {
  const r = index.get(address);
  if (isNodeResource(r)) return [address];
  return allRefsOf(r.expressions, index).filter((a) => isNodeResource(index.get(a)));
}

const SCOPE_RESOURCE_GROUP = /^\/subscriptions\/[^/]+\/resourceGroups\/([^/]+)$/i;
/** ID の文字列で書かれた範囲。値の一致か、名前と所属と種類の一致で解決する。所属や種類まで比べられなければ推定にする */
function scopeFromText(text, index, assignment) {
  if (/^\/subscriptions\/[^/]+\/?$/i.test(text) || /^\/providers\/Microsoft\.Management\/managementGroups\//i.test(text)) return { whole: true };
  const group = text.match(SCOPE_RESOURCE_GROUP)?.[1];
  if (group) return { groupName: group };
  const nodes = [...index.values()].filter((r) => isNodeResource(r) && sameStack(r, assignment));
  const id = parseResourceId(text);
  const certain = nodes.filter((r) => (typeof r.values.id === 'string' && sameText(r.values.id, text)) || (id && matchesId(r, id) === true));
  if (certain.length) return { targets: certain.map((r) => r.address) };
  const possible = id ? nodes.filter((r) => matchesId(r, id) === null) : [];
  return possible.length ? { targets: possible.map((r) => r.address), inferred: true } : {};
}

/** 範囲の解決。{ whole } はサブスクリプション以上、{ groupName } はリソースグループ、{ targets } はリソース、{} は読めない */
function scopeOf(assignment, index) {
  const refs = allRefsOf(assignment.expressions.scope, index).map((a) => index.get(a));
  if (refs.some((r) => WHOLE_SCOPE_TYPES.has(r.type))) return { whole: true };
  const group = refs.find((r) => r.type === RESOURCE_GROUP);
  if (group) return { groupName: group.values.name };
  const targets = [...new Set(refs.flatMap((r) => ownerNodes(r.address, index)))];
  if (targets.length) return { targets };
  const text = valueAt(assignment, 'scope');
  return typeof text === 'string' && text !== '' ? scopeFromText(text, index, assignment) : {};
}

const groupMembers = (name, index, assignment) => [...index.values()].filter((r) => isNodeResource(r) && sameStack(r, assignment) && r.values.resource_group_name === name && SERVICE_NODES[r.type].role !== 'identity').map((r) => r.address);

// 役割の名前から決める操作の種類。名前で決める推定で、読めない名前は unknown にする
const OPERATION_OF_ROLE = Object.freeze([
  ['permission', /^(?:User Access Administrator|Role Based Access Control Administrator)$/],
  ['all', /^Owner$|Data Owner$|Administrator$/],
  ['read', /(?:Reader|Receiver|Viewer)$/],
  ['read+write', /Contributor$/],
  ['write', /(?:Sender|Writer)$/],
  ['invoke', /(?:User|Operator)$/],
]);
const OPERATION_OF_ACTION = Object.freeze([
  ['permission', /^Microsoft\.Authorization\/(?:roleAssignments|roleDefinitions)\/(?:write|delete)$/],
  ['all', /(?:^|\/)\*$/],
  ['read', /\/read$/],
  ['write', /\/(?:write|delete)$/],
  ['invoke', /\/action$/],
]);

export const operationOfName = (name) => OPERATION_OF_ROLE.find(([, pattern]) => pattern.test(name))?.[0] ?? 'unknown';
export const operationOf = (action) => OPERATION_OF_ACTION.find(([, pattern]) => pattern.test(action))?.[0] ?? operationOfName(action);

/** 付いているロール。組み込みのものは名前だけで、中身は plan に無い */
const policyOf = (role) => (role.address ? { name: role.name, address: role.address } : { name: role.name, builtin: true });

/** 定義済みのロールへの権限。図のサービス全体の線に使う services と access も持つ */
function presetGrant(role, targets) {
  const known = role.level === 'all';
  return { target: PRESET.of(role.name), scope: { targets: targets ?? (known ? 'all' : 'unknown'), actions: role.level }, actions: [], services: known ? ['*'] : [], access: 'all', operation: operationOfName(role.name), policy: policyOf(role), known };
}

function resourceGrant(role, target, targets) {
  return { target, scope: { targets, actions: role.level }, actions: role.actions, services: [], operations: Object.fromEntries(role.actions.map((a) => [a, operationOf(a)])), policy: policyOf(role) };
}

/** 条件（ABAC）付きの割り当てか。条件の中身は読まないので、書かれていれば範囲も操作も言えない。condition は書かなくても plan で未確定になる */
function isConditional(assignment) {
  const value = valueAt(assignment, 'condition');
  return value === UNKNOWN ? 'condition' in assignment.expressions : typeof value === 'string' && value !== '';
}

function conditionalGrants(role, scope, index, assignment) {
  const weak = { ...role, level: 'unknown' };
  const targets = scope.targets ?? (scope.groupName ? groupMembers(scope.groupName, index, assignment) : []);
  const grants = targets.length ? targets.map((t) => resourceGrant(weak, t, 'unknown')) : [presetGrant(weak, 'unknown')];
  return grants.map((grant) => ({ ...grant, inferred: scope.inferred, conditional: true }));
}

function assignmentGrants(assignment, index) {
  const role = roleIn(assignment, index);
  const scope = scopeOf(assignment, index);
  if (isConditional(assignment)) return conditionalGrants(role, scope, index, assignment);
  if (scope.whole) return [presetGrant(role)];
  if (scope.targets) return scope.targets.map((t) => ({ ...resourceGrant(role, t, 'listed'), inferred: scope.inferred }));
  if (scope.groupName) {
    const members = groupMembers(scope.groupName, index, assignment);
    return members.length ? members.map((t) => resourceGrant(role, t, 'pattern')) : [presetGrant(role, 'pattern')];
  }
  return [presetGrant(role, 'unknown')];
}

/** @returns {Array<{ principal: string, target: string, scope: object, actions: string[], services: string[], address: string, role: string, inferred?: boolean }>} */
export function roleGrants(index) {
  return resourcesOfType(index, ASSIGNMENT).flatMap((assignment) => {
    const principal = principalOf(assignment, index);
    return assignmentGrants(assignment, index).map((grant) => ({ ...grant, principal, address: assignment.address }));
  });
}
