export function lookup(facts) {
  const byId = new Map(facts.resources.map((r) => [r.id, r]));
  const byType = Map.groupBy(facts.relations, (r) => r.type);
  const byTypeFrom = Map.groupBy(facts.relations, (r) => `${r.type}|${r.from}`);
  return {
    resource: (id) => byId.get(id),
    resources: () => facts.resources,
    roleOf: (id) => byId.get(id)?.role,
    relations: (type) => byType.get(type) ?? [],
    out: (type, from) => byTypeFrom.get(`${type}|${from}`) ?? [],
    resourcesOfRole: (role) => facts.resources.filter((r) => r.role === role && r.managed),
  };
}
