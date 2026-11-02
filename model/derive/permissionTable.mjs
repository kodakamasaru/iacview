// 導出（権限の表）: 権限の線を「アクセス元 → 権限 → アクセス先 → 操作」の行にする。判定はしない。
import { actionLabel } from '../common.mjs';
import { isBaselineAction, principalOf } from './display.mjs';
import { scopeNodeId } from './grants.mjs';

const PRINCIPAL = 'principal:';
const PRESET = 'preset:';
const EXTERNAL = 'external:';
const ANY = 'any:*';
const SCOPE = 'all:';
const NO_GRANT = 'なし';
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
  if (r.to?.startsWith(PRESET)) return builtin ? official(r.to.slice(PRESET.length)) : { name: r.to.slice(PRESET.length), builtin: false };
  if (!first?.address) return null;
  return { name: policyName(first.address), address: first.address, ...(rest.length ? { document: rest.at(-1).address } : {}) };
}

/** 除く対象の呼び方。plan のリソースは名前、ほかは書かれた値 */
const exclusionNames = (excluded, nameOf) => excluded.flatMap(({ value, targets }) => (targets.length ? targets.map(nameOf) : [value]));

/** 許可の関係から、許可内容の呼び方を決める。用途の分かるポリシーは用途、NotAction は除く操作、内容の書かれていない許可は access を見る */
function operationLabels(relations, actions, purposesOf) {
  const details = relations.map((r) => r.detail);
  const excluded = details.flatMap((d) => d.excludedActions ?? []);
  if (excluded.length) return [`${actionLabel(excluded)} 以外`];
  const purposes = relations.flatMap((r) => (r.to?.startsWith(PRESET) && r.detail.access === 'service' ? purposesOf(r.to.slice(PRESET.length), r.evidence?.[0]?.address) : []));
  if (purposes.length) return purposes;
  const operations = (actions.length ? actions.map((a) => details.map((d) => d.operations?.[a]).find(Boolean) ?? 'unknown') : details.map((d) => d.operation ?? d.access ?? 'unknown')).flatMap((op) => op.split('+'));
  const labels = OPERATION_ORDER.filter((key) => operations.includes(key)).map((key) => OPERATION_LABEL[key]);
  return labels.length ? labels : [OPERATION_LABEL.unknown];
}

/** 信頼する相手。クラウドの呼び方があればそれを使う */
function trustee(name) {
  const { kind, icon, trusted } = principalOf(name);
  const { service: _service, ...called } = trusted ?? {};
  return { name, kind, ...called, icon };
}

/** ワイルドカードを含む操作の形を、正規表現にする */
const actionPattern = (action) => new RegExp(`^${action.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

/** 2 つの操作の形が重なるか */
const actionsOverlap = (a, b) => actionPattern(a).test(b) || actionPattern(b).test(a);

/**
 * 行の許可に効くかもしれない Deny か。許可の内容が書かれていない行には効くものとする。
 * 条件付きのものもあるので、許可は消さずに添える
 */
function denyApplies({ to, detail }, target, actions) {
  const excluded = (detail.excludedTargets ?? []).flatMap((x) => x.targets);
  const onTarget = to === ANY ? !excluded.includes(target) : to === target || target === undefined || target?.startsWith(SCOPE);
  if (!onTarget) return false;
  if (detail.actions.length === 0) return !actions.every((a) => detail.excludedActions?.some((x) => actionsOverlap(x, a)) ?? false) || actions.length === 0;
  return actions.length === 0 || detail.actions.some((a) => actions.some((b) => actionsOverlap(a, b)));
}

/** Deny の呼び方 */
function denyLabel({ to, detail }, nameOf) {
  const excepted = exclusionNames(detail.excludedTargets ?? [], nameOf);
  const scope = excepted.length ? `${excepted.join(', ')} 以外` : to === ANY ? ALL_TARGETS : nameOf(to);
  const operations = detail.actions.length ? actionLabel(detail.actions) : detail.excludedActions?.length ? `${actionLabel(detail.excludedActions)} 以外` : '';
  return [detail.conditional ? '条件付きの拒否' : '拒否', operations, scope].filter(Boolean).join(' ');
}

/** 操作が全部、線にしない基本の実行権限の許可 */
const isBaselineOnly = (r) => r.to === ANY && r.detail.actions.length > 0 && r.detail.actions.every(isBaselineAction);

/**
 * @param {{ edges: object[] }} view 権限の視点
 * @param {{ kindOf: (id: string) => string, relationOf: (id: string) => object | undefined, trustedBy: (role: string) => string[], serviceOf: (id: string) => string | undefined, baselineOf: (role: string) => { purposes: string[], via: string[] }, grants?: object[], denies?: object[], resourceIds?: string[], assumable?: (role: string) => boolean, nameOf?: (id: string) => string, policyName?: (address: string) => string, policyUrl?: (name: string, address?: string) => string | undefined, purposesOf?: (name: string, address?: string) => string[] }} facts
 *   serviceOf はリソースのサービス名、baselineOf は線にしない基本の実行権限の用途と根拠の関係。grants はすべての許可の関係、denies は Deny の関係、resourceIds は操作対象になれるリソース。
 *   assumable は他の相手が使う前提の主体か。policyName は書かれたポリシーの名前、policyUrl は定義済みのものの公式の定義、purposesOf は定義済みのものの用途
 * @returns {{ rows: object[], scopes: Record<string, string[]>, resources: string[] }}
 *   rows は線 1 本につき 1 行（target が null の行は、線にならない許可か、ロールの基本の実行権限か、許可の見つからないロール）。
 *   opaque の行は操作対象の範囲が読めず、outside の行は図に無い相手への許可。except と excludes は除く対象の呼び方と ID、denies は効くかもしれない Deny の呼び方。scopes はリソースを含む全リソース許可の行き先。resources は操作対象の項目になれるリソースで、opaque の行はどれにも届くかもしれない
 */
export function permissionTable(view, { kindOf, relationOf, trustedBy, serviceOf, baselineOf, grants: grantRelations = [], denies = [], resourceIds = [], assumable = () => true, nameOf = (id) => id, policyName = (id) => id, policyUrl = () => undefined, purposesOf = () => [] }) {
  const assumed = Map.groupBy(view.edges.filter((e) => e.kind === 'runs-as'), (e) => e.target);
  /** 使うものと、信頼する相手の和。同じサービスの相手は使うもので言えている。どちらも無い主体（ユーザーなど）は、権限の持ち主が操作者 */
  const sourcesOf = (role) => {
    const users = assumed.get(role)?.map((e) => ({ id: e.source, kind: kindOf(e.source) })) ?? [];
    const usedServices = new Set(users.map((u) => serviceOf(u.id)));
    const others = trustedBy(role).filter((name) => !usedServices.has(principalOf(name).trusted?.service)).map(trustee);
    const sources = [...users, ...others];
    return sources.length || assumable(role) ? sources : [{ id: role, kind: kindOf(role) }];
  };
  const spelled = spelledOutGrants(view.edges);
  const isGrant = (e) => GRANT_KINDS.has(e.kind) && !(e.kind === 'preset' && e.via.some((id) => spelled.has(id)));
  const relationsOf = (via) => via.flatMap((id) => relationOf(id) ?? []);
  const deniesOf = Map.groupBy(denies, (d) => d.from);
  const denyLabels = (role, target, actions) => [...new Set([...(deniesOf.get(role) ?? []), ...(deniesOf.get(`${PRINCIPAL}*`) ?? [])].filter((d) => denyApplies(d, target, actions)).map((d) => denyLabel(d, nameOf)))];
  const policies = (relations) => [...new Map(relations.flatMap((r) => policyOf(r, { policyName, policyUrl }) ?? []).map((p) => [p.address ?? p.name, p])).values()];
  const row = (e, role, sources) => {
    const relations = relationsOf(e.via);
    // 用途の分かるポリシーの中身は入力に無いので、操作対象は言えない
    const serviceOperation = relations.some((r) => r.detail.access === 'service');
    // サービス全体への線になった許可は、範囲が分かっている
    const opaque = !serviceOperation && !e.target?.startsWith(SCOPE) && relations.some((r) => r.detail.scope?.targets === 'unknown');
    const excepted = relations.flatMap((r) => r.detail.excludedTargets ?? []);
    const restrictions = denyLabels(role, e.target, e.actions);
    return { id: e.id, role, sources, target: e.target, targetKind: kindOf(e.target), operations: operationLabels(relations, e.actions, purposesOf), policies: policies(relations), ...(excepted.length ? { except: exclusionNames(excepted, nameOf), excludes: excepted.flatMap((x) => x.targets) } : {}), ...(restrictions.length ? { denies: restrictions } : {}), ...(serviceOperation ? { targetLabel: UNKNOWN_TARGET } : {}), ...(opaque ? { opaque } : {}), operationsInferred: relations.some((r) => r.detail.operationsBasis === 'inferred'), serviceOperation, actions: e.actions, basis: e.basis };
  };
  const grants = view.edges.filter(isGrant).map((e) => row(e, e.source, sourcesOf(e.source)));
  // 線にならない許可（操作対象がリソースで言えないもの）も、権限があることは隠さない
  const drawn = new Set(view.edges.flatMap((e) => e.via));
  const targetLabelOf = (r) => (r.to !== ANY ? (r.to.startsWith(EXTERNAL) ? r.to.slice(EXTERNAL.length) : nameOf(r.to)) : r.detail.scope.targets === 'unknown' ? UNKNOWN_TARGET : ALL_TARGETS);
  const undrawn = grantRelations.filter((r) => !drawn.has(r.id) && !isBaselineOnly(r)).map((r) => ({
    ...row({ id: `grant:${r.id}`, via: [r.id], actions: r.detail.actions, basis: r.basis }, r.from, sourcesOf(r.from)),
    target: null,
    targetKind: null,
    targetLabel: targetLabelOf(r),
    ...(r.to !== ANY ? { outside: true } : {}),
  }));
  const directSource = (id) => (id.startsWith(PRINCIPAL) ? trustee(id.slice(PRINCIPAL.length)) : { id, kind: kindOf(id) });
  const direct = view.edges.filter((e) => e.kind === 'resource-policy').map((e) => row(e, null, [directSource(e.source)]));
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
