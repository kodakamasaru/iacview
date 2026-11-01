// 抽出（値の読み取り、GCP）: 未確定の値を、plan の after_unknown の形に合わせて読む。
import { exprAt, UNKNOWN, valueAt } from '../plan.mjs';

/** after_unknown のどこかに true があるか（部分的に未確定な集合やブロック） */
export const anyUnknown = (mask) => mask === true || (mask != null && typeof mask === 'object' && Object.values(mask).some(anyUnknown));

/**
 * パスの値を読む。親のブロックごと未確定でも、書かれていれば UNKNOWN にする。
 * 書かれていないブロックが未確定なのは、API の既定が入るだけなので fallback を返す
 */
export function readAt(r, path, fallback) {
  const keys = path.split('.');
  const unknownAt = keys.findIndex((_, i) => {
    const mask = keys.slice(0, i + 1).reduce((cur, k) => (cur == null ? undefined : cur[k]), r.unknown);
    return mask === true;
  });
  if (unknownAt < 0) return valueAt(r, path) ?? fallback;
  return exprAt(r.expressions, keys.slice(0, unknownAt + 1).join('.')) ? UNKNOWN : fallback;
}
