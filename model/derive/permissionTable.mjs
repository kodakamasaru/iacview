// 導出（権限の表）: 権限の線を「アクセス元 → 権限 → アクセス先 → 操作」の行にする。判定はしない。
import { principalOf } from './display.mjs';
import { scopeNodeId } from './grants.mjs';

const PRINCIPAL = 'principal:';
const PRESET = 'preset:';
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
 * 線の根拠のポリシー。定義済みのものは名前だけで、中身は plan に無い。
 * 書かれたものは、付いている先（address）と中身の入れ物（document）を分けて持つ
 */
function policiesOf(evidence, details, { policyName, policyUrl }) {
  const given = details.flatMap((d) => (d.policy ? [d.policy] : []));
  const built = given.filter((p) => p.builtin).map((p) => ({ name: p.name, builtin: true, url: policyUrl(p.name) }));
  const own = given.filter((p) => !p.builtin).map((p) => ({ name: p.name, address: p.address }));
  if (given.length) return [...built, ...own];
  const [first, ...rest] = evidence;
  if (!first?.address) return [];
  return [{ name: policyName(first.address), address: first.address, ...(rest.length ? { document: rest.at(-1).address } : {}) }];
}

/** 線の根拠の関係から、許可内容の呼び方を決める。用途の分かるポリシーは用途、内容の書かれていない許可は access を見る */
function operationLabels(e, relationOf) {
  const details = e.via.map((id) => relationOf(id)?.detail ?? {});
  const purposes = details.flatMap((d) => d.purposes ?? []);
  if (purposes.length) return purposes;
  const operations = e.actions.length ? e.actions.map((a) => details.map((d) => d.operations?.[a]).find(Boolean) ?? 'unknown') : details.map((d) => d.operation ?? d.access ?? 'unknown');
  return OPERATION_ORDER.filter((key) => operations.includes(key)).map((key) => OPERATION_LABEL[key]);
}

/** 信頼する相手。クラウドの呼び方があればそれを使う */
function trustee(name) {
  const { kind, icon, trusted } = principalOf(name);
  return { name, kind, ...trusted, icon };
}

/**
 * @param {{ edges: object[] }} view 権限の視点
 * @param {{ kindOf: (id: string) => string, relationOf: (id: string) => object | undefined, trustedBy: (role: string) => string[], serviceOf: (id: string) => string | undefined, baselineOf: (role: string) => { purposes: string[], evidence: object[] }, policyName?: (address: string) => string, policyUrl?: (name: string) => string | undefined }} facts
 *   serviceOf はリソースのサービス名、baselineOf は線にしない基本の実行権限の用途と根拠。policyName は書かれたポリシーの名前、policyUrl は定義済みのものの公式の定義
 * @returns {{ rows: object[], scopes: Record<string, string[]> }}
 *   rows は線 1 本につき 1 行（target が null の行は、ロールの基本の実行権限か、許可の見つからないロール）。scopes はリソースを含む全リソース許可の行き先
 */
export function permissionTable(view, { kindOf, relationOf, trustedBy, serviceOf, baselineOf, policyName = (id) => id, policyUrl = () => undefined }) {
  const assumed = Map.groupBy(view.edges.filter((e) => e.kind === 'runs-as'), (e) => e.target);
  // 使うものが読めないロールは、信頼するサービスをアクセス元にする
  const sourcesOf = (role) => assumed.get(role)?.map((e) => ({ id: e.source, kind: kindOf(e.source) })) ?? trustedBy(role).map(trustee);
  const spelled = spelledOutGrants(view.edges);
  const isGrant = (e) => GRANT_KINDS.has(e.kind) && !(e.kind === 'preset' && e.via.some((id) => spelled.has(id)));
  const presetOf = (e) => e.via.flatMap((id) => (relationOf(id)?.to?.startsWith(PRESET) ? [relationOf(id)] : []));
  const policies = (e) => {
    const presets = presetOf(e).filter((r) => !r.detail.policy).map((r) => ({ name: r.to.slice(PRESET.length), builtin: r.detail.builtin === true, url: r.detail.builtin ? policyUrl(r.to.slice(PRESET.length)) : undefined }));
    return presets.length ? presets : policiesOf(e.evidence, e.via.map((id) => relationOf(id)?.detail ?? {}), { policyName, policyUrl });
  };
  // 用途の分かるポリシーの中身は入力に無いので、操作対象は言えない
  const serviceOperationOf = (e) => e.via.some((id) => relationOf(id)?.detail.access === 'service');
  const row = (e, role, sources) => ({ id: e.id, role, sources, target: e.target, targetKind: kindOf(e.target), operations: operationLabels(e, relationOf), policies: policies(e), ...(serviceOperationOf(e) ? { targetLabel: UNKNOWN_TARGET } : {}), serviceOperation: serviceOperationOf(e), actions: e.actions, basis: e.basis });
  const grants = view.edges.filter(isGrant).map((e) => row(e, e.source, sourcesOf(e.source)));
  const directSource = (id) => (id.startsWith(PRINCIPAL) ? trustee(id.slice(PRINCIPAL.length)) : { id, kind: kindOf(id) });
  const direct = view.edges.filter((e) => e.kind === 'resource-policy').map((e) => row(e, null, [directSource(e.source)]));
  // 線にしない基本の実行権限。許可の 1 つも無いロールも行に出す
  const granted = new Set(grants.map((r) => r.role));
  const basics = [...new Set([...assumed.keys(), ...granted])].flatMap((role) => {
    const { purposes, evidence } = baselineOf(role);
    if (purposes.length === 0 && granted.has(role)) return [];
    return [{ id: `role:${role}`, role, sources: sourcesOf(role), target: null, targetKind: null, serviceOperation: true, targetLabel: purposes.length ? ALL_TARGETS : NO_GRANT, operations: purposes.length ? purposes : [NO_GRANT], policies: policiesOf(evidence, [], { policyName, policyUrl }), actions: [], basis: 'declared' }];
  });
  const rows = [...grants, ...basics, ...direct];

  const targets = new Set(rows.map((r) => r.target));
  const scopesOf = (id) => [scopeNodeId(serviceOf(id)), scopeNodeId('*')].filter((scope) => scope !== id && targets.has(scope));
  return { rows, scopes: Object.fromEntries([...targets].filter(Boolean).map((id) => [id, scopesOf(id)]).filter(([, scopes]) => scopes.length)) };
}
