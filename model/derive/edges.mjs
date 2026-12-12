import { strongerBasis, weakerBasis } from '../schema.mjs';

export function edge({ source, target, kind, labels = [], basis = 'declared', via = [], rule = null, evidence = [], actions = [], bidirectional = false }) {
  return { source, target, kind, labels, inferred: basis === 'inferred', evidence, actions, bidirectional, basis, via, ...(rule ? { rule } : {}) };
}

export function mergeEdges(edges) {
  const merged = edges.reduce((acc, e) => {
    const id = `${e.kind}:${e.source}->${e.target}`;
    const prev = acc.get(id);
    const next = prev
      ? {
          ...prev,
          labels: [...new Set([...prev.labels, ...e.labels])],
          evidence: [...prev.evidence, ...e.evidence],
          actions: [...new Set([...prev.actions, ...e.actions])],
          inferred: prev.inferred && e.inferred,
          basis: strongerBasis(prev.basis, e.basis),
          via: [...new Set([...prev.via, ...e.via])],
        }
      : { ...e, id };
    return new Map(acc).set(id, next);
  }, new Map());
  return [...merged.values()].map(({ labels, ...e }) => ({ ...e, label: labels.join(', ') }));
}

export const pairKey = (a, b) => [a, b].sort().join('|');

export function joinedBasis(relations) {
  const basis = relations.map((r) => r.basis).reduce(weakerBasis);
  return basis === 'inferred' ? { basis, rule: relations.find((r) => r.basis === 'inferred').rule } : { basis };
}

export function commonPrefix(names) {
  const counts = names
    .flatMap((n) => [...n.matchAll(/-/g)].map((m) => n.slice(0, m.index + 1)))
    .reduce((acc, p) => acc.set(p, (acc.get(p) ?? 0) + 1), new Map());
  const threshold = names.length / 2;
  return [...counts.entries()]
    .filter(([, c]) => c > threshold)
    .map(([p]) => p)
    .sort((a, b) => b.length - a.length)[0] ?? '';
}
