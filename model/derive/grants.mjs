// 表示器: 権限をどの線にするか。問題かどうかは決めない（evaluate/ が決める）。
// 図では、全リソースへの許可を、個々のリソースではなく「サービス全体」への線にする。
import { actionLabel } from '../facts/labels.mjs';
import { ANY_TARGET, PRESET } from '../schema.mjs';
import { joinedBasis } from './edges.mjs';
import { baselinePurpose, isBaselineAction } from './display.mjs';

const isPreset = (grant) => PRESET.matches(grant.to);

/** 図に出さない基本の実行権限の用途 */
export function baselinePurposes(f, role) {
  const type = f.resource(role)?.type;
  const grants = f.out('grant', role).filter((r) => r.to === ANY_TARGET && r.detail.actions.some((a) => baselinePurpose(a, type)));
  return { purposes: [...new Set(grants.flatMap((r) => r.detail.actions.flatMap((a) => baselinePurpose(a, type) ?? [])))], via: grants.map((r) => r.id) };
}

/** 図に出す、対象か全リソースへの許可。対象の読めない許可は、全リソースと言えないので線にしない */
export function directGrants(f) {
  return f.relations('grant').filter((r) => !isPreset(r) && r.detail.scope?.targets !== 'unknown' && (r.to !== ANY_TARGET || r.detail.actions.some((a) => !isBaselineAction(a, f.resource(r.from)?.type))));
}

function scopeLabel({ service, access }) {
  const all = service === '*';
  if (access === 'read') return `${all ? '*' : service}:読み取り`;
  if (access === 'invoke') return `${service}:呼び出し`;
  return `${all ? '*' : service}:*`;
}

/** 許可の関係を、ロール × サービスにまとめる（操作も * なら、すべてのサービス） */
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

/** 全リソースが対象と分かっている定義済みの権限 */
function presetGrants(f) {
  return f
    .relations('grant')
    .filter((r) => isPreset(r) && r.detail.services.length)
    .map((r) => {
      const scope = { service: r.detail.services[0], access: r.detail.access };
      return { role: r.from, service: scope.service, access: scope.access, label: `${scopeLabel(scope)}（${PRESET.valueOf(r.to)}）`, actions: [], ...joinedBasis([r]), via: [r.id], evidence: r.evidence };
    });
}

/**
 * 全リソースへの許可
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @returns {Array<{ role: string, service: string, access: string, label: string, actions: string[], basis: string, rule?: string, via: string[], evidence: object[] }>}
 *   service: サービス名。'*' はすべてのサービス
 */
export function broadGrants(f) {
  return [...groupedGrants(f, directGrants(f).filter((r) => r.to === ANY_TARGET)), ...presetGrants(f)];
}

/** 中身の分からない定義済みの権限の名前 */
export function unknownPresets(f, role) {
  return f.out('grant', role).filter((r) => isPreset(r) && !r.detail.known).map((r) => PRESET.valueOf(r.to));
}

