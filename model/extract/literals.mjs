// 抽出（文字列の参照）: 参照ではなく名前や ID の文字列で書かれた相手を、参照と同じものとして解決する。
// 同じ接続でも、参照で書くか文字列を直接書くかで結果が変わらないようにする。
// 解決の結果を式の resolved に入れるので、配線を読む側は書き方を区別しない。
// ここは Terraform の式をたどるだけで、クラウドの知識は持たない。何を相手とみなすかは aws/literals.mjs などが渡す。
import { refsOf } from './plan.mjs';

/** 式の木と値をいっしょにたどり、参照が解決できていない葉に、値から解決した相手を入れる */
function resolveTree(expr, value, resolveValue, index) {
  if (Array.isArray(expr)) return expr.map((e, i) => resolveTree(e, value?.[i], resolveValue, index));
  if (expr == null || typeof expr !== 'object') return expr;
  const isLeaf = 'constant_value' in expr || 'references' in expr;
  if (!isLeaf) return Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, resolveTree(v, value?.[k], resolveValue, index)]));
  if (refsOf(expr, index).length) return expr;
  // [var.x] のように、リストの式でも値の方が要素ごとに読める
  const resolved = [...new Set([value].flat().filter((v) => typeof v === 'string').flatMap(resolveValue))];
  return resolved.length ? { ...expr, resolved } : expr;
}

/**
 * @param {Map<string, object>} index indexPlan() の結果
 * @param {{ isCandidate: (r: object) => boolean, nameAttrs: Record<string, string[]>, targetsOfValue: (value: string, candidates: object[], byName: boolean) => string[] }} rules クラウドごとの解決の規則
 * @returns {Map<string, object>} 文字列の参照を解決した index
 */
export function withLiteralRefs(index, { isCandidate, nameAttrs, targetsOfValue }) {
  const candidates = [...index.values()].filter(isCandidate);
  return new Map(
    [...index.entries()].map(([address, r]) => {
      if (r.mode !== 'managed') return [address, r];
      const names = new Set(nameAttrs[r.type] ?? []);
      const others = candidates.filter((c) => c.address !== address);
      const expressions = Object.fromEntries(
        Object.entries(r.expressions).map(([attr, expr]) => [attr, resolveTree(expr, r.values?.[attr], (value) => targetsOfValue(value, others, names.has(attr)), index)]),
      );
      return [address, Object.freeze({ ...r, expressions })];
    }),
  );
}
