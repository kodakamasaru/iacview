// 範囲が無制限の権限を、ロールごと・サービスごとにまとめる。範囲の解決は抽出器が行い、ここは正本を読むだけ。
// 図では、全リソースへの許可を、個々のリソースではなく「サービス全体」への太い線にする。権限を絞った構成なら線は出ず、
// 全リソース許可が多い構成ほど太い線が増える（インフラの状態がそのまま図の見やすさに出る）。
import { actionLabel, weakerBasis } from '../common.mjs';

/** 組み合わせた正本の関係の確度（不確かなほう）と、推定が混じっていればその規則 */
function basisOf(relations) {
  const basis = relations.map((r) => r.basis).reduce(weakerBasis);
  return basis === 'inferred' ? { basis, rule: relations.find((r) => r.basis === 'inferred').rule } : { basis };
}

function scopeLabel({ service, access }) {
  const all = service === '*';
  if (access === 'read') return `${all ? '*' : service}:読み取り`;
  if (access === 'invoke') return `${service}:呼び出し`;
  return `${all ? '*' : service}:*`;
}

/** 許可の関係を、ロール × サービスにまとめる（Action も * なら、すべてのサービス） */
function groupedGrants(relations) {
  const entries = relations.flatMap((r) => r.detail.unrestricted.map(({ service, action }) => ({ role: r.from, service, action, relation: r })));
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
      ...basisOf(members),
      via: members.map((r) => r.id),
      evidence: members.flatMap((r) => r.evidence),
    };
  });
}

/** 全リソースが対象の管理ポリシー */
function managedGrants(f) {
  return f.relations('managed-policy').flatMap((r) => {
    const name = r.to.replace(/^managed:/, '');
    const { scope } = r.detail;
    if (!scope) return [];
    return [{ role: r.from, service: scope.service, access: scope.access, label: `${scopeLabel(scope)}（${name}）`, actions: [], ...basisOf([r]), via: [r.id], evidence: r.evidence }];
  });
}

/**
 * 全リソースへの許可
 * @param {ReturnType<import('./lookup.mjs').lookup>} f 正本の索引
 * @returns {Array<{ role: string, service: string, access: string, label: string, actions: string[], basis: string, rule?: string, via: string[], evidence: object[] }>}
 *   service: サービス名（s3 など）。'*' はすべてのサービス
 */
export function broadGrants(f) {
  return [...groupedGrants(f.relations('allow').filter((r) => r.to === 'any:*')), ...managedGrants(f)];
}

/** 個別のリソースに対して、操作を絞っていない許可（s3:* など） */
export function wideActionGrants(f) {
  return groupedGrants(f.relations('allow').filter((r) => r.to !== 'any:*'));
}

/** 全リソース許可の行き先のノード ID（サービス全体 / 全体） */
export function scopeNodeId(service) {
  return `all:${service}`;
}
