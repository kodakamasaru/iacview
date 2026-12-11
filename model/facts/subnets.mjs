export function publicSubnets(f) {
  const routesToIgw = (table) => f.out('route', table).some((route) => f.roleOf(route.to) === 'internet-gateway');
  return new Set(f.relations('route-table').filter((rt) => routesToIgw(rt.to)).map((rt) => rt.from));
}
