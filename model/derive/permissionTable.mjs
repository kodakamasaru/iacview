// 導出（権限の表）: 権限の線を「アクセス元 → 権限 → アクセス先 → 操作」の行にする。判定はしない。
import { actionLabel } from '../facts/labels.mjs';
import { ANY_TARGET, EXTERNAL, PRESET, PRINCIPAL } from '../schema.mjs';
import { isBaselineAction, principalOf } from './display.mjs';
import { isScopeId, scopeNodeId } from './ids.mjs';

const NO_GRANT = 'なし';
const UNREAD_DENY = '内容不明の拒否';
const CONDITIONAL = '条件付き';
// 操作対象をリソースで言えない行の呼び方
const ALL_TARGETS = 'すべてのリソース';
const UNKNOWN_TARGET = '不明';
const GRANT_KINDS = new Set(['allow', 'preset', 'allow-broad']);
const OPERATION_LABEL = Object.freeze({ all: 'すべて', permission: '権限変更', write: '書き込み', invoke: '実行', read: '読み取り', unknown: '不明' });
const OPERATION_ORDER = Object.keys(OPERATION_LABEL);

/** 中身の分かる全リソース許可は、許可の内容をラベルに持つので、元の定義済みの権限の行は要らない */
function spelledOutGrants(edges) {
  return new Set(edges.filter((e) => e.kind === 'allow-broad' && e.actions.length === 0).flatMap((e) => e.via));
}

/**
 * 許可の根拠のポリシー。定義済みのものは名前だけで、中身は plan に無い。
 * 書かれたものは、付いている先（address）と中身の入れ物（document）を分けて持つ
 */
function policyOf(r, { policyName, policyUrl }) {
  const { policy, builtin } = r.detail;
  const [first, ...rest] = r.evidence ?? [];
  const official = (name) => ({ name, builtin: true, url: policyUrl(name, first?.address) });
  if (policy) return policy.builtin ? official(policy.name) : { name: policy.name, address: policy.address };
  if (r.to && PRESET.matches(r.to)) return builtin ? official(PRESET.valueOf(r.to)) : { name: PRESET.valueOf(r.to), builtin: false };
  if (!first?.address) return null;
  return { name: policyName(first.address), address: first.address, ...(rest.length ? { document: rest.at(-1).address } : {}) };
}

/** 除く対象の呼び方。plan のリソースは名前、ほかは書かれた値。バケットと中身を両方書いても 1 回 */
const exclusionNames = (excluded, nameOf) => [...new Set(excluded.flatMap(({ value, targets }) => (targets.length ? targets.map(nameOf) : [value])))];

/** すべての関係が除いている対象。除かない関係があれば、その対象にも届く */
function commonExclusions(relations) {
  const [first = [], ...rest] = relations.map((r) => r.detail.excludedTargets ?? []);
  return first.filter((x) => rest.every((list) => list.some((y) => y.value === x.value)));
}

/** 許可の関係から、許可内容の呼び方を決める。用途の分かるポリシーは用途、NotAction は除く操作、内容の書かれていない許可は access を見る */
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

/** 信頼する相手。主体が関わるリソースのクラウドの呼び方を使う */
function trustee(name, holderType) {
  const { kind, icon, trusted } = principalOf(name, holderType);
  const { service: _service, ...called } = trusted ?? {};
  return { name, kind, ...called, icon };
}

/** Deny の呼び方 */
function denyLabel(deny, nameOf) {
  if (deny.unread) return UNREAD_DENY;
  const excepted = exclusionNames(deny.excludedTargets ?? [], nameOf);
  const scope = excepted.length ? `${excepted.join(', ')} 以外` : deny.to === ANY_TARGET ? ALL_TARGETS : nameOf(deny.to);
  const operations = deny.actions.length ? actionLabel(deny.actions) : deny.excludedActions?.length ? `${actionLabel(deny.excludedActions)} 以外` : '';
  const kind = deny.partial ? '一部の相手への拒否' : deny.conditional ? '条件付きの拒否' : '拒否';
  return [kind, operations, scope].filter(Boolean).join(' ');
}

/** 操作が全部、線にしない基本の実行権限の許可 */
const isBaselineOnly = (r, holderType) => r.to === ANY_TARGET && r.detail.actions.length > 0 && r.detail.actions.every((a) => isBaselineAction(a, holderType));

/**
 * @param {{ edges: object[] }} view 権限の視点
 * @param {{ kindOf: (id: string) => string, relationOf: (id: string) => object | undefined, trustedBy: (role: string) => string[], typeOf?: (id: string) => string | undefined, serviceOf: (id: string) => string | undefined, baselineOf: (role: string) => { purposes: string[], via: string[] }, grants?: object[], resourceIds?: string[], assumable?: (role: string) => boolean, nameOf?: (id: string) => string, policyName?: (address: string) => string, policyUrl?: (name: string, address?: string) => string | undefined, purposesOf?: (name: string, address?: string) => string[] }} facts
 *   serviceOf はリソースのサービス名、baselineOf は線にしない基本の実行権限の用途と根拠の関係。grants はすべての許可の関係、resourceIds は操作対象になれるリソース。
 *   assumable は他の相手が使う前提の主体か。policyName は書かれたポリシーの名前、policyUrl は定義済みのものの公式の定義、purposesOf は定義済みのものの用途
 * @returns {{ rows: object[], scopes: Record<string, string[]>, resources: string[] }}
 *   rows は線 1 本につき 1 行（target が null の行は、線にならない許可か、ロールの基本の実行権限か、許可の見つからないロール）。
 *   opaque の行は操作対象の範囲が読めず、outside の行は図に無い相手への許可。except は除く対象の呼び方（除く対象の項目でも行は隠さない。バケットと中身のように一部だけのことがある）、denies は効くかもしれない Deny の呼び方。scopes はリソースを含む全リソース許可の行き先。resources は操作対象の項目になれるリソースで、opaque の行はどれにも届くかもしれない
 */
export function permissionTable(view, { kindOf, relationOf, trustedBy, typeOf = () => undefined, serviceOf, baselineOf, grants: grantRelations = [], resourceIds = [], assumable = () => true, nameOf = (id) => id, policyName = (id) => id, policyUrl = () => undefined, purposesOf = () => [] }) {
  const assumed = Map.groupBy(view.edges.filter((e) => e.kind === 'runs-as'), (e) => e.target);
  /** 使うものと、信頼する相手の和。同じサービスの相手は使うもので言えている。どちらも無い主体（ユーザーなど）は、権限の持ち主が操作者 */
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
    // 用途の分かるポリシーの中身は入力に無いので、操作対象は言えない
    const serviceOperation = relations.some((r) => r.detail.access === 'service');
    // サービス全体への線になった許可は、範囲が分かっている
    const opaque = !serviceOperation && !(e.target && isScopeId(e.target)) && relations.some((r) => r.detail.scope?.targets === 'unknown');
    const excepted = commonExclusions(relations);
    const restrictions = [...new Set(relations.flatMap((r) => r.detail.denies ?? []).map((d) => denyLabel(d, nameOf)))];
    return { id: e.id, role, sources, target: e.target, targetKind: kindOf(e.target), operations: operationLabels(relations, e.actions, purposesOf), policies: policies(relations), ...(excepted.length ? { except: exclusionNames(excepted, nameOf) } : {}), ...(restrictions.length ? { denies: restrictions } : {}), ...(relations.some((r) => r.detail.conditional) ? { qualifier: CONDITIONAL } : {}), ...(serviceOperation ? { targetLabel: UNKNOWN_TARGET } : {}), ...(opaque ? { opaque } : {}), operationsInferred: relations.some((r) => r.detail.operationsBasis === 'inferred'), serviceOperation, actions: e.actions, basis: e.basis };
  };
  const grants = view.edges.filter(isGrant).map((e) => row(e, e.source, sourcesOf(e.source)));
  // 線にならない許可（操作対象がリソースで言えないもの）も、権限があることは隠さない
  const drawn = new Set(view.edges.flatMap((e) => e.via));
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
  // 線にしない基本の実行権限。許可の 1 つも無いロールも行に出す
  const granted = new Set([...grants, ...undrawn].map((r) => r.role));
  const basics = [...new Set([...assumed.keys(), ...granted])].flatMap((role) => {
    const { purposes, via } = baselineOf(role);
    if (purposes.length === 0 && granted.has(role)) return [];
    return [{ id: `role:${role}`, role, sources: sourcesOf(role), target: null, targetKind: null, serviceOperation: true, targetLabel: purposes.length ? ALL_TARGETS : NO_GRANT, operations: purposes.length ? purposes : [NO_GRANT], policies: policies(relationsOf(via)), actions: [], basis: 'declared' }];
  });
  const rows = [...grants, ...undrawn, ...basics, ...direct];

  const targets = new Set(rows.map((r) => r.target));
  const scopesOf = (id) => [scopeNodeId(serviceOf(id)), scopeNodeId('*')].filter((scope) => scope !== id && targets.has(scope));
  const scopes = Object.fromEntries([...new Set([...targets, ...resourceIds])].filter(Boolean).map((id) => [id, scopesOf(id)]).filter(([, list]) => list.length));
  return { rows, scopes, resources: resourceIds };
}
