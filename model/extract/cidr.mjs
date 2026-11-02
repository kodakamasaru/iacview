// 抽出（アドレス範囲）: ルールの CIDR と、実体が置かれたサブネットの範囲を比べる。
//   実体の IP は plan で決まらないことが多いので、比べる単位はサブネットの範囲
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/;

/** @returns {{ first: number, last: number } | null} 読めない値（IPv6、サービスタグなど）は null */
function rangeOf(text) {
  const match = typeof text === 'string' ? text.match(IPV4) : null;
  if (!match) return null;
  const [a, b, c, d] = match.slice(1, 5).map(Number);
  const bits = match[5] === undefined ? 32 : Number(match[5]);
  if ([a, b, c, d].some((octet) => octet > 255) || bits > 32) return null;
  const size = 2 ** (32 - bits);
  const first = Math.floor((a * 2 ** 24 + b * 2 ** 16 + c * 2 ** 8 + d) / size) * size;
  return { first, last: first + size - 1 };
}

/**
 * CIDR が範囲の全部とどう重なるか
 * @returns {'covers' | 'apart' | 'partial' | 'unknown'} covers はすべての範囲を含む、apart はどれとも重ならない、partial は一部だけ。
 *   範囲が無いか読めなければ unknown
 */
export function cidrRelation(cidr, ranges) {
  const outer = rangeOf(cidr);
  const inner = ranges.map(rangeOf);
  if (!outer || inner.length === 0 || inner.some((r) => !r)) return 'unknown';
  if (inner.every((r) => outer.first <= r.first && r.last <= outer.last)) return 'covers';
  return inner.every((r) => r.last < outer.first || outer.last < r.first) ? 'apart' : 'partial';
}

/** 実体ごとの、置かれたサブネットの範囲。cidrsOf はサブネットの範囲を返す。読めないサブネットは null の範囲にして、全体を unknown にする */
export function subnetRanges(relations, cidrsOf) {
  const placed = Map.groupBy(relations.filter((r) => r.type === 'in-subnet'), (r) => r.from);
  return (node) => (placed.get(node) ?? []).flatMap((r) => {
    const cidrs = cidrsOf(r.to);
    return cidrs.length ? cidrs : [null];
  });
}
