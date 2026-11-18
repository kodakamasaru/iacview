// 抽出（アドレス範囲）: 実体の IP は plan で決まらないことが多いので、比べる単位はサブネットの範囲

/** 実体ごとの、置かれたサブネットの範囲。cidrsOf はサブネットの範囲を返す。読めないサブネットは null の範囲にして、全体を unknown にする */
export function subnetRanges(relations, cidrsOf) {
  const placed = Map.groupBy(relations.filter((r) => r.type === 'in-subnet'), (r) => r.from);
  return (node) => (placed.get(node) ?? []).flatMap((r) => {
    const cidrs = cidrsOf(r.to);
    return cidrs.length ? cidrs : [null];
  });
}
