// 抽出（送信の拒否）: 既定で送信が通るクラウドの、届かない組の解決。クラウドの違いは関係の detail に解決してから渡す。
//   firewall-egress の from は、ルールを 1 組として評価する単位。組ごとに独立に効き、どれか 1 組の拒否で止まる
//   detail: { access: 'allow' | 'deny', priority, wide, ports, unread, sources, outside }。
//   wide は宛先がすべて、priority は小さいほど優先、sources は当たる実体をファイアウォールで絞ったもの、outside は宛先がネットワークの外だけ。
//   to がファイアウォールの関係は、そのメンバーへの宛先
import { relation } from './relation.mjs';

const isAll = (ports) => ports.protocol === '-1' || ports.protocol === 'all';
const samePorts = (a, b) => isAll(a) || isAll(b) || (a.protocol === b.protocol && a.from <= b.to && b.from <= a.to);
const covers = (outer, inner) => isAll(outer) || (outer.protocol === inner.protocol && outer.from <= inner.from && inner.to <= outer.to);

/** 宛先の実体に当たる拒否か */
const deniesTarget = ({ to, detail }, targetGroups) => detail.wide || targetGroups.has(to);

/** 宛先の実体に当たるかもしれない許可か。CIDR は相手のアドレスと比べないので、当たるとみなす */
const mayAllowTarget = ({ to, detail }, targetGroups) => !detail.outside && (detail.cidr !== undefined || targetGroups.has(to));

/** 全宛先の拒否があり、それより優先する許可が 1 つも無いポートか。読めないルールがあれば言い切らない */
function denied(rules, ports, targetGroups) {
  if (rules.some((r) => r.detail.unread)) return false;
  const denies = rules.filter((r) => r.detail.access === 'deny' && deniesTarget(r, targetGroups) && covers(r.detail.ports, ports));
  if (denies.length === 0) return false;
  const first = Math.min(...denies.map((r) => r.detail.priority));
  return !rules.some((r) => r.detail.access === 'allow' && r.detail.priority < first && samePorts(r.detail.ports, ports) && mayAllowTarget(r, targetGroups));
}

/**
 * 受信は許可されているのに、送信の拒否で届かない組
 * @param {object[]} relations 受信の許可、置き場所、送信のルールの関係
 */
export function denyBlockedPaths(relations) {
  const ofType = (type) => relations.filter((r) => r.type === type);
  const members = Map.groupBy(ofType('in-firewall'), (r) => r.to);
  const firewallsOf = Map.groupBy(ofType('in-firewall'), (r) => r.from);
  const egressOf = Map.groupBy(ofType('firewall-egress'), (r) => r.from);
  const groupsOf = (node) => new Set((firewallsOf.get(node) ?? []).map((r) => r.to));
  const rulesOf = (node) => {
    const groups = groupsOf(node);
    const applies = ({ detail }) => !detail.sources?.length || detail.sources.some((id) => groups.has(id));
    return [node, ...groups].flatMap((id) => (egressOf.get(id) ?? []).filter(applies));
  };
  return ofType('firewall-allow')
    .filter((allow) => allow.detail.cidr === undefined)
    .flatMap((allow) =>
      (members.get(allow.from) ?? []).flatMap(({ from: source }) => {
        const rules = rulesOf(source);
        const sets = [...Map.groupBy(rules, (r) => r.from).values()];
        return (members.get(allow.to) ?? [])
          .filter(({ from: target }) => target !== source)
          .flatMap(({ from: target }) => {
            const targetGroups = groupsOf(target);
            const blocking = sets.filter((set) => denied(set, allow.detail.ports, targetGroups));
            if (blocking.length === 0) return [];
            return [relation({ type: 'egress-blocked', from: source, to: target, detail: { ports: allow.detail.ports }, evidence: [...allow.evidence, ...blocking.flat().filter((r) => r.detail.access === 'deny').flatMap((r) => r.evidence)], key: allow.id })];
          });
      }),
    );
}
