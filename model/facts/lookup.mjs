// 正本（facts）を引くための索引。導出器は plan を見ず、ここから引いた事実だけで図を組み立てる。

/**
 * @param {{ resources: object[], relations: object[] }} facts
 */
export function lookup(facts) {
  const byId = new Map(facts.resources.map((r) => [r.id, r]));
  const byType = Map.groupBy(facts.relations, (r) => r.type);
  const byTypeFrom = Map.groupBy(facts.relations, (r) => `${r.type}|${r.from}`);
  const position = new Map(facts.relations.map((r, i) => [r.id, i]));
  return {
    /** 正本の中での順番（種類をまたいで並べ直すときに使う） */
    order: (r) => position.get(r.id),
    resource: (id) => byId.get(id),
    resources: () => facts.resources,
    typeOf: (id) => byId.get(id)?.type,
    roleOf: (id) => byId.get(id)?.role,
    /** その種類の関係（正本に出てきた順） */
    relations: (type) => byType.get(type) ?? [],
    /** from から出ているその種類の関係 */
    out: (type, from) => byTypeFrom.get(`${type}|${from}`) ?? [],
    /** その種類の管理対象のリソース（正本に出てきた順） */
    resourcesOfType: (type) => facts.resources.filter((r) => r.type === type && r.managed),
    /** その役割の管理対象のリソース（正本に出てきた順） */
    resourcesOfRole: (role) => facts.resources.filter((r) => r.role === role && r.managed),
  };
}
