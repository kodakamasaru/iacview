// 正本から決まるサブネットの性質（評価器と表示器の両方が使う）

/** インターネットの出入口へのルートを持つルートテーブルを使うサブネット = パブリックサブネット */
export function publicSubnets(f) {
  const routesToIgw = (table) => f.out('route', table).some((route) => f.roleOf(route.to) === 'internet-gateway');
  return new Set(f.relations('route-table').filter((rt) => routesToIgw(rt.to)).map((rt) => rt.from));
}
