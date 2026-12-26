import { cidrRelation } from '../../cidr.mjs';
import { relation } from '../relations/relation.mjs';
import { ALL_PROTOCOLS, ANY_TARGET, isAllPorts } from '../../schema.mjs';

const EGRESS_RULE = 'firewall-egress';
const ACCESSES = new Set(['allow', 'deny']);

export function egressRule({ ruleSet, to, rule, access, priority, ports, wide, cidr, sources, sourceCidrs, outsideOnly, evidence, key }) {
  if (!ACCESSES.has(access)) throw new Error(`送信のルールの不明な access ${access}`);
  const detail = {
    rule,
    access,
    priority,
    ports,
    wide,
    ...(cidr !== undefined ? { cidr } : {}),
    ...(sources?.length ? { sources } : {}),
    ...(sourceCidrs ? { sourceCidrs } : {}),
    ...(outsideOnly ? { outside: true } : {}),
  };
  return relation({ type: EGRESS_RULE, from: ruleSet, to, detail, evidence, key });
}

export const unreadEgressRule = ({ ruleSet, rule, evidence, key }) => relation({ type: EGRESS_RULE, from: ruleSet, to: ANY_TARGET, detail: { rule, ports: { protocol: ALL_PROTOCOLS }, unread: true }, evidence, key });

const unknownRange = (ports) => ports.from == null || ports.to == null;

export const samePorts = (a, b) => isAllPorts(a) || isAllPorts(b) || ((a.protocol === b.protocol || a.protocol == null || b.protocol == null) && (unknownRange(a) || unknownRange(b) || (a.from <= b.to && b.from <= a.to)));
const covers = (outer, inner) => isAllPorts(outer) || (outer.protocol === inner.protocol && outer.from <= inner.from && inner.to <= outer.to);

function sourceRelation({ detail }, sourceRanges) {
  if (!detail.sourceCidrs) return 'covers';
  const relations = detail.sourceCidrs.map((cidr) => cidrRelation(cidr, sourceRanges));
  if (relations.includes('covers')) return 'covers';
  return relations.every((r) => r === 'apart') ? 'apart' : 'unknown';
}

function denies(rule, { targetGroups, sourceRanges, targetRanges }) {
  const { to, detail } = rule;
  const destination = detail.wide || targetGroups.has(to) || (detail.cidr !== undefined && cidrRelation(detail.cidr, targetRanges) === 'covers');
  return destination && sourceRelation(rule, sourceRanges) === 'covers';
}

function mayAllow(rule, { targetGroups, sourceRanges, targetRanges }) {
  const { to, detail } = rule;
  const destination = targetGroups.has(to) || (detail.cidr !== undefined && cidrRelation(detail.cidr, targetRanges) !== 'apart');
  return !detail.outside && destination && sourceRelation(rule, sourceRanges) !== 'apart';
}

function denied(rules, ports, pair) {
  const matching = rules.filter((r) => r.detail.access === 'deny' && denies(r, pair) && covers(r.detail.ports, ports));
  if (matching.length === 0) return false;
  const first = Math.min(...matching.map((r) => r.detail.priority));
  return !rules.some((r) => r.detail.access === 'allow' && r.detail.priority < first && samePorts(r.detail.ports, ports) && mayAllow(r, pair));
}

const isUnread = (rules) => rules.some((r) => r.detail.unread);

function blockedRelation({ allow, source, target, blocking, unread }) {
  if (blocking.length) {
    return relation({ type: 'egress-blocked', from: source, to: target, detail: { ports: allow.detail.ports }, evidence: [...allow.evidence, ...blocking.flat().filter((r) => r.detail.access === 'deny').flatMap((r) => r.evidence)], key: allow.id });
  }
  if (unread.length) {
    return relation({ type: 'egress-blocked', from: source, to: target, detail: { ports: allow.detail.ports, unread: true }, evidence: [...allow.evidence, ...unread.flat().filter((r) => r.detail.unread).flatMap((r) => r.evidence)], key: allow.id });
  }
  return null;
}

export function denyBlockedPaths(relations, rangesOf = () => []) {
  const ofType = (type) => relations.filter((r) => r.type === type);
  const members = Map.groupBy(ofType('in-firewall'), (r) => r.to);
  const firewallsOf = Map.groupBy(ofType('in-firewall'), (r) => r.from);
  const egressOf = Map.groupBy(ofType(EGRESS_RULE), (r) => r.from);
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
            const blocking = sets.filter((set) => !isUnread(set) && denied(set, allow.detail.ports, pair));
            const unread = sets.filter(isUnread);
            return [blockedRelation({ allow, source, target, blocking, unread })].filter(Boolean);
          });
      }),
    );
}
