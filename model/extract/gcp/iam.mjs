// 抽出（権限、GCP）: *_iam_member / binding / policy を「誰に、どのロールを、何に対して」に読み解く。
// 誰でも（allUsers など）は権限ではなく公開の事実にする（exposure.mjs）。
import { allRefsOf, blocksOf, refsOf, resourcesOfType, sameStack, UNKNOWN, unreadText, valueAt } from '../plan.mjs';
import { EXTRACT_RULES, relation } from '../relation.mjs';
import { displayName, isNodeResource, isSupportedType, rowOf } from './catalog.mjs';
import { anyUnknown, inProject, matchesEmail, projectOfPath } from './values.mjs';
import { ANY_TARGET, PRESET, PRINCIPAL } from '../../schema.mjs';

const IAM_TYPE = /^(.+)_iam_(member|binding|policy)$/;
// 組織の階層に付ける権限。対象は個別のリソースではなく、その下のすべて
const HIERARCHY_TYPES = new Set(['google_project', 'google_folder', 'google_organization']);
// Cloud Run の IAM は、関数（第 2 世代）にも、もう一方の世代のサービスにも使える
const RUN_TYPES = ['google_cloud_run_service', 'google_cloud_run_v2_service', 'google_cloudfunctions2_function'];
const OWNER_TYPES = Object.freeze({ google_cloud_run_service: RUN_TYPES, google_cloud_run_v2_service: RUN_TYPES });

const NOT_OWNER_ATTRS = new Set(['member', 'members', 'role', 'policy_data', 'condition', 'project', 'location', 'region', 'zone']);
const CUSTOM_ROLE_TYPES = ['google_project_iam_custom_role', 'google_organization_iam_custom_role'];

const PUBLIC_MEMBERS = new Set(['allUsers', 'allAuthenticatedUsers']);
const isPublicMember = (member) => PUBLIC_MEMBERS.has(member);

const serviceAccounts = (expr, index) => allRefsOf(expr, index).filter((a) => index.get(a).type === 'google_service_account');

/**
 * 値の中のサービスアカウントのメールを、サービスアカウントに突き合わせる。同じスタックはプロジェクトまで比べ、別のスタックはメールの完全一致だけ
 * @returns {{ account?: string, certain: boolean }} プロジェクトが読めない一致は certain が false
 */
function accountOfMember(member, index, from) {
  const accounts = resourcesOfType(index, 'google_service_account');
  const local = accounts.filter((s) => sameStack(s, from));
  const certain = local.find((s) => matchesEmail(s, member) === true) ?? accounts.find((s) => s.values.email === member.replace(/^serviceAccount:/, ''));
  return { account: (certain ?? local.find((s) => matchesEmail(s, member) === null))?.address, certain: Boolean(certain) };
}

// 値も参照も読めない主体。権限があることは残す
const UNREAD_MEMBER = '未確定';

/**
 * 権限を受ける相手。値と参照の両方から読む
 * @returns {{ accounts: string[], others: string[], isPublic: boolean, unread: boolean, inferred: string[] }}
 *   accounts は plan の中のサービスアカウント、others はそれ以外の主体（値が読めない主体は、値の元のリソースのアドレスか UNREAD_MEMBER）。
 *   inferred は accounts のうち、プロジェクトまでは読めなかったもの。
 *   unread は読めない値が残っている。リソースの属性を指す値は未確定でも、誰でも（allUsers）にはならない
 */
function membersOf(literal, unknown, expr, index, from) {
  const fromValues = literal.map((m) => ({ member: m, ...accountOfMember(m, index, from) }));
  const named = fromValues.filter((m) => !m.account && !isPublicMember(m.member)).map((m) => m.member);
  const accounts = [...new Set([...serviceAccounts(expr, index), ...fromValues.flatMap((m) => m.account ?? [])])];
  const refs = allRefsOf(expr, index);
  const unread = unknown && refs.length === 0;
  const unresolved = unknown ? refs.filter((a) => !accounts.includes(a)) : [];
  return {
    accounts,
    others: [...named, ...unresolved, ...(unread ? [UNREAD_MEMBER] : [])],
    isPublic: literal.some(isPublicMember),
    unread,
    inferred: fromValues.filter((m) => m.account && !m.certain).map((m) => m.account),
  };
}

function literalMembers(r) {
  const unknownOf = (path) => valueAt(r, path) === UNKNOWN;
  const list = [...(typeof r.values.member === 'string' ? [r.values.member] : []), ...(Array.isArray(r.values.members) ? r.values.members : [])];
  return { list: list.filter((m) => typeof m === 'string'), unknown: unknownOf('member') || anyUnknown(r.unknown?.members) };
}

function parsedPolicy(text) {
  try {
    const bindings = JSON.parse(text).bindings;
    return Array.isArray(bindings) ? bindings : null;
  } catch {
    return null;
  }
}

const UNREAD_POLICY = Object.freeze([{ members: { accounts: [], others: [UNREAD_MEMBER], isPublic: false, unread: true, inferred: [] } }]);
const strings = (list) => (list ?? []).filter((m) => typeof m === 'string');
const isReadList = (list) => Array.isArray(list) && list.every((m) => typeof m === 'string');

/**
 * policy_data の JSON と、参照している google_iam_policy データソースのブロックを合わせて読む。
 * ブロックは集合なので、値の順番は書いた順と違う。式はロールで突き合わせる
 */
function policyBindings(r, index) {
  const policy = refsOf(r.expressions.policy_data, index).map((a) => index.get(a)).find((d) => d.type === 'google_iam_policy');
  const parsed = typeof r.values.policy_data === 'string' ? parsedPolicy(r.values.policy_data) : null;
  const written = blocksOf(policy?.expressions.binding);
  const exprsOf = (role) => written.filter((e) => e.role?.constant_value === role);
  const blocks = policy?.values.binding ?? parsed;
  // 読めない部分のあるブロックは、誰に許可したかが残りの値からは言えない
  const unreadBlocks = (Array.isArray(blocks) && blocks.includes(null)) || anyUnknown(policy?.unknown?.binding) ? UNREAD_POLICY : [];
  if (blocks) return [...blocksOf(blocks).map((b) => ({ role: b.role, roleExpr: exprsOf(b.role)[0]?.role, members: membersOf(strings(b.members), !isReadList(b.members), exprsOf(b.role).map((e) => e.members), index, r), conditional: b.condition?.length > 0 || (Boolean(b.condition) && !Array.isArray(b.condition)) })), ...unreadBlocks];
  if (!written.length) return UNREAD_POLICY;
  // 値が未確定のときは、書かれた式だけを読む
  return written.map((expr) => {
    const literal = strings(expr.members?.constant_value);
    return { role: expr.role?.constant_value, roleExpr: expr.role, members: membersOf(literal, literal.length === 0, expr.members, index, r), conditional: false };
  });
}

function bindingsOf(r, index) {
  if (IAM_TYPE.exec(r.type)[2] === 'policy') return policyBindings(r, index);
  const { list, unknown } = literalMembers(r);
  const memberExpr = { member: r.expressions.member, members: r.expressions.members };
  return [{ role: r.values.role, members: membersOf(list, unknown, memberExpr, index, r), conditional: (r.values.condition ?? []).length > 0 }];
}

/** 権限の対象。種類の決まった本体を優先し、部品（データベースなど）に付いた権限は、それが属するノードにする */
function ownersOf(r, index, ownerType) {
  const types = OWNER_TYPES[ownerType] ?? [ownerType];
  const written = Object.entries(r.expressions).filter(([attr]) => !NOT_OWNER_ATTRS.has(attr)).flatMap(([, expr]) => allRefsOf(expr, index));
  const refs = [...new Set(written)].filter((a) => index.get(a).mode === 'managed');
  const typed = refs.filter((a) => types.includes(index.get(a).type));
  const nodes = typed.filter((a) => isNodeResource(index.get(a)));
  if (nodes.length) return nodes;
  const others = refs.filter((a) => isNodeResource(index.get(a)));
  if (others.length) return others;
  if (typed.length) return typed;
  return ownersByName(r, index, types);
}

/** 対象を参照ではなく名前で書いたとき。値の最後の部品と本体の名前を、同じスタックの同じプロジェクトで突き合わせる */
function ownersByName(r, index, types) {
  const texts = Object.entries(r.values).filter(([attr, v]) => !NOT_OWNER_ATTRS.has(attr) && typeof v === 'string').map(([, v]) => v);
  const names = (o) => texts.some((text) => text.split('/').at(-1) === displayName(o) && inProject(o, projectOfPath(text) ?? r.values.project));
  return types.flatMap((type) => resourcesOfType(index, type)).filter((o) => isNodeResource(o) && sameStack(o, r) && names(o)).map((o) => o.address);
}

/** IAM のリソースを 1 行ずつの権限にする */
export function iamBindings(index) {
  return [...index.values()]
    .filter((r) => r.mode === 'managed' && isSupportedType(r.type) && IAM_TYPE.test(r.type))
    .flatMap((r) => {
      const ownerType = IAM_TYPE.exec(r.type)[1];
      const hierarchy = HIERARCHY_TYPES.has(ownerType);
      const owners = hierarchy ? [] : ownersOf(r, index, ownerType);
      return bindingsOf(r, index).map((b) => ({ roleExpr: r.expressions.role, ...b, address: r.address, hierarchy, owners }));
    });
}

// 全権限と決まっている基本ロール
const WIDE_ROLES = new Set(['roles/owner', 'roles/editor']);
// 全リソースが対象の基本ロール。図のサービス単位の線と文言に使う。判定には使わない
const BASIC_SCOPE = Object.freeze({
  'roles/owner': { service: '*', access: 'all' },
  'roles/editor': { service: '*', access: 'all' },
  'roles/viewer': { service: '*', access: 'read' },
});

/** カスタムロールは、定義の permissions が plan に書かれている */
function customRole(binding, index) {
  const refs = refsOf(binding.roleExpr, index).filter((a) => CUSTOM_ROLE_TYPES.includes(index.get(a).type));
  const byId = CUSTOM_ROLE_TYPES.flatMap((type) => resourcesOfType(index, type)).filter((c) => typeof binding.role === 'string' && binding.role.split('/').at(-1) === c.values.role_id && binding.role.includes('/roles/') && inProject(c, projectOfPath(binding.role)));
  return index.get(refs[0]) ?? byId[0];
}

const permissionService = (permission) => permission.split(':')[0];

/** storage.objects.get → storage:objects.get。正本の「サービス:操作」の形にする */
// 役割の名前から決める操作の種類。名前で決める推定で、読めない名前は unknown にする
const OPERATION_OF_ROLE = Object.freeze([
  ['permission', /\biam\.|securityAdmin$|IamAdmin$/i],
  ['all', /^roles\/owner$|^OWNER$|admin$/i],
  ['read', /(?:viewer|reader|subscriber)$/i],
  ['read+write', /editor$/i],
  ['write', /(?:writer|creator|publisher)$/i],
  ['invoke', /(?:invoker|user|runner)$/i],
]);
const OPERATION_OF_VERB = Object.freeze([
  ['permission', /setIamPolicy$/],
  ['read', /(?:get|list)$/],
  ['write', /(?:create|update|delete)$/],
]);

export const roleOperation = (role) => OPERATION_OF_ROLE.find(([, pattern]) => pattern.test(role ?? ''))?.[0] ?? 'unknown';
export const permissionOperation = (permission) => OPERATION_OF_VERB.find(([, pattern]) => pattern.test(permission))?.[0] ?? 'unknown';

/** 許可の操作の種類。カスタムロールは権限の動詞、定義済みのロールは名前から決める */
function operationsOfGrant(actions, custom) {
  return { operations: Object.fromEntries(actions.map((a) => [a, custom ? permissionOperation(a) : roleOperation(a)])), operationsBasis: 'inferred' };
}

const actionsOf = (custom) => blocksOf(custom.values.permissions).map((p) => p.replace('.', ':'));

/** 付いているロール。定義済みのものは名前だけで、中身は plan に無い */
const policyOf = (role, custom) => (custom ? { policy: { name: custom.values.title ?? custom.values.role_id ?? custom.address, address: custom.address } } : role ? { policy: { name: role, builtin: true } } : {});

/** 階層に付けたロール: 定義済みのロールは中身が plan に無いので、範囲を言えるのは基本ロールだけ */
function hierarchyGrant({ role, conditional }, custom) {
  if (custom) {
    const actions = actionsOf(custom);
    return { to: ANY_TARGET, detail: { scope: { targets: conditional ? 'unknown' : 'all', actions: actions.length ? 'listed' : 'unknown' }, actions, services: [...new Set(actions.map(permissionService))], ...operationsOfGrant(actions, true), ...policyOf(role, custom) } };
  }
  const level = WIDE_ROLES.has(role) && !conditional ? 'all' : 'unknown';
  const basic = BASIC_SCOPE[role];
  return { to: PRESET.of(role ?? '未確定'), detail: { scope: { targets: level, actions: level }, actions: [], services: basic ? [basic.service] : [], access: basic?.access, operation: roleOperation(role), operationsBasis: 'inferred', ...policyOf(role), known: Boolean(basic) } };
}

/** 個別の対象に付けたロール */
function resourceGrant(target, { role, conditional }, custom) {
  const actions = custom ? actionsOf(custom) : role ? [role] : [];
  const level = conditional ? 'unknown' : WIDE_ROLES.has(role) ? 'all' : custom ? 'listed' : 'unknown';
  return { to: target, detail: { scope: { targets: conditional ? 'unknown' : 'listed', actions: level }, actions, services: [...new Set(custom ? actions.map(permissionService) : [])], ...operationsOfGrant(actions, Boolean(custom)), ...policyOf(role, custom) } };
}

/** 対象が plan の中に見つからないロール。権限があることだけを残す */
const outsideGrant = ({ role }) => ({ to: PRESET.of(role ?? '未確定'), detail: { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [], operation: roleOperation(role), operationsBasis: 'inferred', ...policyOf(role), known: false } });

const basisOf = (inferred) => (inferred ? { basis: 'inferred', rule: EXTRACT_RULES.nameWithoutOwner } : { basis: 'resolved' });

/** 権限を受ける相手と、grant の関係 */
function grantsOf(binding, index) {
  const custom = customRole(binding, index);
  const grants = binding.hierarchy ? [hierarchyGrant(binding, custom)] : binding.owners.length ? binding.owners.map((o) => resourceGrant(o, binding, custom)) : [outsideGrant(binding)];
  const principals = [...binding.members.accounts, ...binding.members.others.map((m) => PRINCIPAL.of(m))];
  const evidence = [{ text: binding.role ?? 'IAM', address: binding.address }];
  const conditionally = binding.conditional ? { conditional: true } : {};
  return principals.flatMap((from) => grants.map((g) => relation({ type: 'grant', from, to: g.to, ...basisOf(binding.members.inferred.includes(from)), detail: { ...g.detail, ...conditionally }, evidence, key: binding.address })));
}

const DATASET_MEMBER_ATTRS = ['iam_member', 'user_by_email', 'group_by_email', 'domain', 'special_group'];

/** BigQuery のデータセットは、IAM のリソースのほかに access ブロックでも権限を書く */
function datasetAccess(index) {
  const memberOf = (a) => a.iam_member || (a.user_by_email && `user:${a.user_by_email}`) || (a.group_by_email && `group:${a.group_by_email}`) || (a.domain && `domain:${a.domain}`) || a.special_group;
  const inline = resourcesOfType(index, 'google_bigquery_dataset').flatMap((d) => blocksOf(d.values.access).map((a) => ({ address: d.address, target: d.address, role: a.role, member: memberOf(a) })));
  const separate = resourcesOfType(index, 'google_bigquery_dataset_access').flatMap((a) =>
    allRefsOf(a.expressions.dataset_id, index).filter((d) => index.get(d).type === 'google_bigquery_dataset').map((target) => ({ address: a.address, target, role: a.values.role, member: memberOf(a.values) })),
  );
  return [...inline, ...separate].filter((a) => a.member && !/^project(?:Owners|Readers|Writers)$/.test(a.member));
}

const MEMBER_ATTRS = ['iam_member', 'user_by_email', 'group_by_email', 'domain', 'special_group'];

/** 誰に許可したかが読めないデータセット */
export function datasetsUnread(index) {
  const inline = resourcesOfType(index, 'google_bigquery_dataset').filter((d) => unreadText(d, 'access', index)).map((d) => d.address);
  const separate = resourcesOfType(index, 'google_bigquery_dataset_access').filter((a) => MEMBER_ATTRS.some((attr) => unreadText(a, attr, index))).flatMap((a) => allRefsOf(a.expressions.dataset_id, index));
  return [...inline, ...separate];
}

export function datasetPublicAccess(index) {
  return datasetAccess(index).filter((a) => isPublicMember(a.member));
}

/** 書いた権限が未確定のデータセット。access は書かなくても plan で未確定になる */
export function datasetUnreadAccess(index) {
  const inline = resourcesOfType(index, 'google_bigquery_dataset').filter((d) => d.expressions.access && anyUnknown(d.unknown?.access)).map((d) => d.address);
  const member = (a) => DATASET_MEMBER_ATTRS.some((attr) => a.expressions[attr] && anyUnknown(a.unknown?.[attr]));
  const separate = resourcesOfType(index, 'google_bigquery_dataset_access').filter(member).flatMap((a) => allRefsOf(a.expressions.dataset_id, index).filter((d) => index.get(d).type === 'google_bigquery_dataset'));
  return [...inline, ...separate];
}

const datasetGrant = (from, { address, target, role }, member, inferred) =>
  relation({ type: 'grant', from, to: target, ...basisOf(inferred), detail: { scope: { targets: 'listed', actions: 'unknown' }, actions: role ? [role] : [], ...operationsOfGrant(role ? [role] : [], false), ...policyOf(role), services: [] }, evidence: [{ text: role ?? 'IAM', address }], key: `${address}#${member}` });

/** 主体の値が読めない access。書かれた式の参照から主体を読む。式はブロックに分かれていないことがあるので、ブロックを問わず集める */
function datasetUnreadMembers(index) {
  const pick = (expressions) => Object.fromEntries(DATASET_MEMBER_ATTRS.map((attr) => [attr, expressions?.[attr]]));
  const isUnread = (mask) => mask === true || DATASET_MEMBER_ATTRS.some((attr) => mask?.[attr] === true);
  const masks = ({ access }) => (access === true ? [true] : Array.isArray(access) ? access : []);
  const inline = resourcesOfType(index, 'google_bigquery_dataset').filter((d) => d.expressions.access).flatMap((d) => masks(d.unknown).flatMap((mask, i) => (isUnread(mask) ? [{ address: d.address, target: d.address, role: d.values.access?.[i]?.role, exprs: blocksOf(d.expressions.access).map(pick) }] : [])));
  const written = (a) => isUnread(Object.fromEntries(DATASET_MEMBER_ATTRS.map((attr) => [attr, a.expressions[attr] && a.unknown?.[attr]])));
  const separate = resourcesOfType(index, 'google_bigquery_dataset_access').filter(written).flatMap((a) => allRefsOf(a.expressions.dataset_id, index).filter((d) => index.get(d).type === 'google_bigquery_dataset').map((target) => ({ address: a.address, target, role: a.values.role, exprs: pick(a.expressions) })));
  return [...inline, ...separate].flatMap((access) => {
    const { accounts, others } = membersOf([], true, access.exprs, index, index.get(access.target));
    return [...accounts, ...others.map((m) => PRINCIPAL.of(m))].map((from) => datasetGrant(from, access, from, false));
  });
}

function datasetGrants(index) {
  const read = datasetAccess(index).filter((a) => !isPublicMember(a.member)).map((a) => {
    const { account, certain } = accountOfMember(a.member.replace(/^user:/, ''), index, index.get(a.target));
    return datasetGrant(account ?? PRINCIPAL.of(a.member), a, a.member, account && !certain);
  });
  return [...read, ...datasetUnreadMembers(index)];
}

export const permissionRelations = (index, bindings) => [...bindings.flatMap((b) => grantsOf(b, index)), ...datasetGrants(index)];

// サービスアカウントを指す属性の名前
const ACCOUNT_KEY = /service_account/;

/** 式の木のうち、キーが keyTest に合う所の下の参照 */
export function refsUnderKey(expr, keyTest, index) {
  if (Array.isArray(expr)) return expr.flatMap((e) => refsUnderKey(e, keyTest, index));
  if (expr == null || typeof expr !== 'object') return [];
  return Object.entries(expr).flatMap(([key, value]) => {
    if (['references', 'constant_value', 'resolved'].includes(key)) return [];
    return keyTest.test(key) ? allRefsOf(value, index) : refsUnderKey(value, keyTest, index);
  });
}

/** 置き場所を受け継ぐ本体（テンプレートやクラスタ）を含めた、リソース自身の形 */
export function shapesOf(r, index) {
  const via = (rowOf(r)?.via ?? []).flatMap((attr) => allRefsOf(r.expressions[attr], index));
  return [r, ...via.flatMap((a) => shapesOf(index.get(a), index))];
}

/** サービスアカウントを指す属性に、値で書かれたメールアドレス。plan の外のサービスアカウントも突き合わせる */
function emailsIn(value, underAccount = false) {
  if (typeof value === 'string') return underAccount && value.includes('@') ? [value] : [];
  if (value == null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) => emailsIn(v, underAccount || ACCOUNT_KEY.test(key)));
}

export const accountEmailsOf = (r, index) => [...new Set(shapesOf(r, index).flatMap((s) => emailsIn(s.values)))];

/** 処理が使うサービスアカウント */
export function serviceAccountsOf(r, index) {
  const refs = shapesOf(r, index).flatMap((s) => refsUnderKey(s.expressions, ACCOUNT_KEY, index));
  return [...new Set(refs)].filter((a) => index.get(a).type === 'google_service_account' && index.get(a).mode === 'managed');
}

export const runsAsRelations = (nodes, index) =>
  nodes.flatMap((r) => serviceAccountsOf(r, index).map((account) => relation({ type: 'runs-as', from: r.address, to: account, detail: { as: 'サービスアカウント' }, evidence: [{ text: 'サービスアカウント', address: r.address }] })));
