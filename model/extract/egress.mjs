// 抽出（送信の拒否）: 既定で送信が通るクラウドの、届かない組の解決。クラウドの違いは関係の detail に解決してから渡す。
//   firewall-egress の from は、ルールを 1 組として評価する単位。組ごとに独立に効き、どれか 1 組の拒否で止まる
//   detail: { access: 'allow' | 'deny', priority, wide, ports, unread, cidr, sources, sourceCidrs, outside }。
//   wide は宛先がすべて、priority は小さいほど優先、sources は当たる実体をファイアウォールで絞ったもの、sourceCidrs は CIDR で絞ったもの、outside は宛先がネットワークの外だけ。
//   to がファイアウォールの関係は、そのメンバーへの宛先
import { cidrRelation } from './cidr.mjs';
import { relation } from './relation.mjs';

const isAll = (ports) => ports.protocol === '-1' || ports.protocol === 'all';
const unknownRange = (ports) => ports.from == null || ports.to == null;

/** 2 つのポートの範囲が重なるかもしれないか。読めない値は重なるとみなす */
export const samePorts = (a, b) => isAll(a) || isAll(b) || ((a.protocol === b.protocol || a.protocol == null || b.protocol == null) && (unknownRange(a) || unknownRange(b) || (a.from <= b.to && b.from <= a.to)));
const covers = (outer, inner) => isAll(outer) || (outer.protocol === inner.protocol && outer.from <= inner.from && inner.to <= outer.to);

/** 送信元の CIDR の絞り込みと、実体の範囲の重なり。絞っていなければ covers */
function sourceRelation({ detail }, sourceRanges) {
  if (!detail.sourceCidrs) return 'covers';
  const relations = detail.sourceCidrs.map((cidr) => cidrRelation(cidr, sourceRanges));
  if (relations.includes('covers')) return 'covers';
  return relations.every((r) => r === 'apart') ? 'apart' : 'unknown';
}

/** 実体の組に必ず当たる拒否か。一部の範囲にしか当たらなければ、当たるとは言わない */
function denies(rule, { targetGroups, sourceRanges, targetRanges }) {
  const { to, detail } = rule;
  const destination = detail.wide || targetGroups.has(to) || (detail.cidr !== undefined && cidrRelation(detail.cidr, targetRanges) === 'covers');
  return destination && sourceRelation(rule, sourceRanges) === 'covers';
}

/** 実体の組に当たるかもしれない許可か。重ならないと分かるものだけ外す */
function mayAllow(rule, { targetGroups, sourceRanges, targetRanges }) {
  const { to, detail } = rule;
  const destination = targetGroups.has(to) || (detail.cidr !== undefined && cidrRelation(detail.cidr, targetRanges) !== 'apart');
  return !detail.outside && destination && sourceRelation(rule, sourceRanges) !== 'apart';
}

/** 実体の組に当たる拒否があり、それより優先する許可が 1 つも無いポートか。読めないルールがあれば言い切らない */
function denied(rules, ports, pair) {
  if (rules.some((r) => r.detail.unread)) return false;
  const matching = rules.filter((r) => r.detail.access === 'deny' && denies(r, pair) && covers(r.detail.ports, ports));
  if (matching.length === 0) return false;
  const first = Math.min(...matching.map((r) => r.detail.priority));
  return !rules.some((r) => r.detail.access === 'allow' && r.detail.priority < first && samePorts(r.detail.ports, ports) && mayAllow(r, pair));
}

/**
 * 受信は許可されているのに、送信の拒否で届かない組
 * @param {object[]} relations 受信の許可、置き場所、送信のルールの関係
 * @param {(node: string) => string[]} [rangesOf] 実体の置かれたサブネットの範囲
 */
export function denyBlockedPaths(relations, rangesOf = () => []) {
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
            const pair = { targetGroups: groupsOf(target), sourceRanges: rangesOf(source), targetRanges: rangesOf(target) };
            const blocking = sets.filter((set) => denied(set, allow.detail.ports, pair));
            if (blocking.length === 0) return [];
            return [relation({ type: 'egress-blocked', from: source, to: target, detail: { ports: allow.detail.ports }, evidence: [...allow.evidence, ...blocking.flat().filter((r) => r.detail.access === 'deny').flatMap((r) => r.evidence)], key: allow.id })];
          });
      }),
    );
}
