const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/;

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

export function cidrRelation(cidr, ranges) {
  const outer = rangeOf(cidr);
  const inner = ranges.map(rangeOf);
  if (!outer || inner.length === 0 || inner.some((r) => !r)) return 'unknown';
  if (inner.every((r) => outer.first <= r.first && r.last <= outer.last)) return 'covers';
  return inner.every((r) => r.last < outer.first || outer.last < r.first) ? 'apart' : 'partial';
}
