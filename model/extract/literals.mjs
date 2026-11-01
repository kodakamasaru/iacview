// 抽出（文字列の参照）: 参照ではなく名前や ID の文字列で書かれた相手を、参照と同じものとして解決する。
// 同じ接続でも、参照で書くか文字列を直接書くかで結果が変わらないようにする。
// 解決の結果を式の resolved に入れるので、配線を読む側は書き方を区別しない。
// ここはIaC の式をたどるだけで、クラウドの知識は持たない。何を相手とみなすかは <クラウド名>/literals.mjs が渡す。
import { refsOf, sameStack } from './plan.mjs';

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
 * 名前は環境ごとに同じことがあるので、相手は同じスタックから探す。スタックをまたぐのは exactTargets の完全一致だけ
 * @param {{ isSource: (r: object) => boolean, isCandidate: (r: object) => boolean, nameAttrs: Record<string, string[]>, targetsOfValue: (value: string, candidates: object[], byName: boolean) => string[], exactTargets?: (value: string, candidates: object[]) => string[] }} rules クラウドごとの解決の規則。isSource は文字列を解決するリソース
 * @returns {Map<string, object>} 文字列の参照を解決した index
 */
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
