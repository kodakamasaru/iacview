// 表示器: 図の線の形と、まとめ方。
import { strongerBasis, weakerBasis } from '../schema.mjs';

/**
 * エッジを作る小さなヘルパー（labels は mergeEdges でまとめる前の配列）
 *   basis    : 確度（declared / resolved / inferred）。inferred は basis から決める
 *   via      : 線の根拠になった正本の関係の id
 *   rule     : 推定した線を作った規則の名前
 */
export function edge({ source, target, kind, labels = [], basis = 'declared', via = [], rule = null, evidence = [], actions = [], bidirectional = false }) {
  return { source, target, kind, labels, inferred: basis === 'inferred', evidence, actions, bidirectional, basis, via, ...(rule ? { rule } : {}) };
}

/**
 * 同じ向き・同じ種類のエッジを1本にまとめる。ラベルと根拠は結合する。
 * @param {Array<object>} edges
 */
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

/** 向きを問わない 2 点の組のキー */
export const pairKey = (a, b) => [a, b].sort().join('|');

/** 組み合わせた正本の関係の確度（不確かなほう）と、推定が混じっていればその規則 */
export function joinedBasis(relations) {
  const basis = relations.map((r) => r.basis).reduce(weakerBasis);
  return basis === 'inferred' ? { basis, rule: relations.find((r) => r.basis === 'inferred').rule } : { basis };
}

/** 名前の大半に共通する "photo-share-" のような接頭辞を落として、図のラベルを短くする */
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
