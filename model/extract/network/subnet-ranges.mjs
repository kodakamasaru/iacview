export function subnetRanges(relations, cidrsOf) {
  const placed = Map.groupBy(relations.filter((r) => r.type === 'in-subnet'), (r) => r.from);
  return (node) => (placed.get(node) ?? []).flatMap((r) => {
    const cidrs = cidrsOf(r.to);
    return cidrs.length ? cidrs : [null];
  });
}
