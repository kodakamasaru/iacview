// 抽出（送信の拒否）: 既定で送信が通るクラウドの、届かない組の解決。クラウドの違いは関係の detail に解決してから渡す。
//   firewall-egress の detail: { access: 'allow' | 'deny', priority, wide, ports, unread }。wide は宛先がすべて、priority は小さいほど優先
import { relation } from './relation.mjs';

const isAll = (ports) => ports.protocol === '-1' || ports.protocol === 'all';
const samePorts = (a, b) => isAll(a) || isAll(b) || (a.protocol === b.protocol && a.from <= b.to && b.from <= a.to);
const covers = (outer, inner) => isAll(outer) || (outer.protocol === inner.protocol && outer.from <= inner.from && inner.to <= outer.to);

/** 全宛先の拒否があり、それより優先する許可が 1 つも無いポートか。読めないルールがあれば言い切らない */
function denied(rules, ports) {
  if (rules.some((r) => r.detail.unread)) return false;
  const denies = rules.filter((r) => r.detail.access === 'deny' && r.detail.wide && covers(r.detail.ports, ports));
  if (denies.length === 0) return false;
  const first = Math.min(...denies.map((r) => r.detail.priority));
  return !rules.some((r) => r.detail.access === 'allow' && r.detail.priority < first && samePorts(r.detail.ports, ports));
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
  const rulesOf = (node) => [node, ...(firewallsOf.get(node) ?? []).map((r) => r.to)].flatMap((id) => egressOf.get(id) ?? []);
  return ofType('firewall-allow')
    .filter((allow) => allow.detail.cidr === undefined)
    .flatMap((allow) =>
      (members.get(allow.from) ?? [])
        .filter((source) => denied(rulesOf(source.from), allow.detail.ports))
        .flatMap((source) =>
          (members.get(allow.to) ?? [])
            .filter((target) => target.from !== source.from)
            .map((target) => relation({ type: 'egress-blocked', from: source.from, to: target.from, detail: { ports: allow.detail.ports }, evidence: [...allow.evidence, ...rulesOf(source.from).filter((r) => r.detail.access === 'deny').flatMap((r) => r.evidence)], key: allow.id })),
        ),
    );
}
