import { allRefsOf, refsAtKeys, refsAtPath, refsOf } from '../plan/plan.mjs';
import { relation } from './relation.mjs';

export function referenceFlows(nodes, index, isTarget) {
  return nodes.flatMap((r) =>
    [...new Set(allRefsOf(r.expressions, index))]
      .filter((to) => to !== r.address && isTarget(to))
      .map((to) => relation({ type: 'flow', from: r.address, to, detail: { label: '参照' }, evidence: [{ text: '設定の参照', address: r.address }], key: r.address })),
  );
}

export function tableFlows(table, index, isTarget) {
  const ends = (r, attr) => (attr === 'self' ? [r.address] : refsAlong(r, attr, index));
  return table.flatMap(({ type, from, to, label }) =>
    [...index.values()]
      .filter((r) => r.type === type && r.mode === 'managed')
      .flatMap((r) =>
        ends(r, from).flatMap((source) =>
          ends(r, to)
            .filter((target) => target !== source && isTarget(source) && isTarget(target))
            .map((target) => relation({ type: 'flow', from: source, to: target, detail: { label }, evidence: [{ text: label, address: r.address }], key: r.address })),
        ),
      ),
  );
}

function refsUnder(resource, path, index) {
  if (path === '*') return allRefsOf(resource.expressions, index);
  const [top, ...rest] = path.split('.');
  return rest.length ? refsAtPath(resource.expressions?.[top], rest, index) : refsOf(resource.expressions?.[top], index);
}

function refsAlong(resource, path, index) {
  const [first, ...hops] = path.split('>');
  return hops.reduce((found, hop) => found.flatMap((a) => refsUnder(index.get(a), hop, index)), refsUnder(resource, first, index));
}

const IDENTIFIER = /_(?:ids?|arns?|names?)$/;
const stemWords = (key) => key.replace(IDENTIFIER, '').split('_');
const namesType = (key, type) => type.endsWith(`_${stemWords(key).join('_')}`);
export const namesTypeByTail = (key, type) => IDENTIFIER.test(key) && stemWords(key).some((_, i, words) => words.length - i >= 2 && type.endsWith(`_${words.slice(i).join('_')}`));

const withoutOwnName = (r) => Object.fromEntries(Object.entries(r.expressions ?? {}).filter(([key]) => !namesType(key, r.type)));

function attributeFlows(rows, nodes, index, isTarget) {
  const typesHere = [...new Set([...index.values()].map((r) => r.type))];
  const keyMatcher = ({ attribute, targets }) => {
    if (attribute) return (key) => attribute.test(key);
    const named = typesHere.filter((type) => targets.test(type));
    return (key) => named.some((type) => namesTypeByTail(key, type));
  };
  return rows.flatMap((row) => {
    const { attribute, targets, label, inbound } = row;
    const matches = keyMatcher(row);
    return nodes.flatMap((r) =>
      [...new Set(refsAtKeys(withoutOwnName(r), matches, index))]
        .filter((other) => other !== r.address && isTarget(other) && targets.test(index.get(other).type) && (attribute || index.get(other).type !== r.type))
        .map((other) => {
          const [from, to] = inbound ? [other, r.address] : [r.address, other];
          return relation({ type: 'flow', from, to, detail: { label }, evidence: [{ text: label, address: r.address }], key: `${r.address}>${label}` });
        }),
    );
  });
}

export function namedFlows(rows, nodes, index, isTarget, known) {
  const pairOf = (r) => [r.from, r.to].sort().join('|');
  const taken = new Set(known.map(pairOf));
  const fresh = attributeFlows(rows, nodes, index, isTarget).filter((r) => !taken.has(pairOf(r)));
  return [...Map.groupBy(fresh, pairOf).values()].map(([first]) => first);
}
