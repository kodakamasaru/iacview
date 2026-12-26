import { refsOf, sameStack } from '../plan/plan.mjs';

function resolveTree(expr, value, resolveValue, index) {
  if (Array.isArray(expr)) return expr.map((e, i) => resolveTree(e, value?.[i], resolveValue, index));
  if (expr == null || typeof expr !== 'object') return expr;
  const isLeaf = 'constant_value' in expr || 'references' in expr;
  if (!isLeaf) return Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, resolveTree(v, value?.[k], resolveValue, index)]));
  if (refsOf(expr, index).length) return expr;
  const resolved = [...new Set([value].flat().filter((v) => typeof v === 'string').flatMap(resolveValue))];
  return resolved.length ? { ...expr, resolved } : expr;
}

export function withLiteralRefs(index, { isSource, isCandidate, nameAttrs, targetsOfValue, exactTargets = () => [] }) {
  const candidates = [...index.values()].filter(isCandidate);
  return new Map(
    [...index.entries()].map(([address, r]) => {
      if (r.mode !== 'managed' || !isSource(r)) return [address, r];
      const names = new Set(nameAttrs[r.type] ?? []);
      const local = candidates.filter((c) => c.address !== address && sameStack(c, r));
      const remote = candidates.filter((c) => !sameStack(c, r));
      const resolveValue = (value, byName) => {
        const found = targetsOfValue(value, local, byName);
        return found.length ? found : exactTargets(value, remote);
      };
      const expressions = Object.fromEntries(
        Object.entries(r.expressions).map(([attr, expr]) => [attr, resolveTree(expr, r.values?.[attr], (value) => resolveValue(value, names.has(attr)), index)]),
      );
      return [address, Object.freeze({ ...r, expressions })];
    }),
  );
}
