// 表示器: 権限をどの線にするか。問題かどうかは決めない（evaluate/ が決める）。
// 図では、全リソースへの許可を、個々のリソースではなく「サービス全体」への線にする。
import { actionLabel, weakerBasis } from '../common.mjs';
import { baselinePurpose, isBaselineAction } from './display.mjs';

const isPreset = (grant) => grant.to.startsWith('preset:');

/** 図に出さない基本の実行権限の用途 */
export function baselinePurposes(f, role) {
  const grants = f.out('grant', role).filter((r) => r.to === 'any:*' && r.detail.actions.some((a) => baselinePurpose(a)));
  return { purposes: [...new Set(grants.flatMap((r) => r.detail.actions.flatMap((a) => baselinePurpose(a) ?? [])))], evidence: grants.flatMap((r) => r.evidence) };
}

/** 図に出す、対象か全リソースへの許可。対象の読めない許可は、全リソースと言えないので線にしない */
export function directGrants(f) {
  return f.relations('grant').filter((r) => !isPreset(r) && r.detail.scope?.targets !== 'unknown' && (r.to !== 'any:*' || r.detail.actions.some((a) => !isBaselineAction(a))));
}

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

/** 許可の関係を、ロール × サービスにまとめる（操作も * なら、すべてのサービス） */
function groupedGrants(relations) {
  const entries = relations.flatMap((r) =>
    r.detail.actions.filter((a) => !isBaselineAction(a)).map((action) => ({ role: r.from, service: action === '*' ? '*' : action.split(':')[0], action, relation: r })),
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
      ...basisOf(members),
      via: members.map((r) => r.id),
      evidence: members.flatMap((r) => r.evidence),
    };
  });
}

/** 全リソースが対象と分かっている定義済みの権限 */
function presetGrants(f) {
  return f
    .relations('grant')
    .filter((r) => isPreset(r) && r.detail.services.length)
    .map((r) => {
      const scope = { service: r.detail.services[0], access: r.detail.access };
      return { role: r.from, service: scope.service, access: scope.access, label: `${scopeLabel(scope)}（${r.to.slice('preset:'.length)}）`, actions: [], ...basisOf([r]), via: [r.id], evidence: r.evidence };
    });
}

/**
 * 全リソースへの許可
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @returns {Array<{ role: string, service: string, access: string, label: string, actions: string[], basis: string, rule?: string, via: string[], evidence: object[] }>}
 *   service: サービス名。'*' はすべてのサービス
 */
export function broadGrants(f) {
  return [...groupedGrants(directGrants(f).filter((r) => r.to === 'any:*')), ...presetGrants(f)];
}

/** 中身の分からない定義済みの権限の名前 */
export function unknownPresets(f, role) {
  return f.out('grant', role).filter((r) => isPreset(r) && !r.detail.known).map((r) => r.to.slice('preset:'.length));
}

/** 全リソース許可の行き先のノード ID（サービス全体 / 全体） */
export function scopeNodeId(service) {
  return `all:${service}`;
}
