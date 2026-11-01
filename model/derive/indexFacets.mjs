// 索引の絞り込み: リソースごとの値を軸ごとに持つ。正本の事実と評価器の指摘をまとめ直すだけで、判定はしない。
const SEVERITY_LABEL = Object.freeze({ error: 'エラー', warning: '警告', unevaluated: '未評価' });
const NONE = 'なし';

/** 値の並び。件数の多い順で、どこにも入らないものの呼び方（none）は最後 */
function byCount(values, none) {
  const counts = Object.values(values).flat().reduce((acc, label) => acc.set(label, (acc.get(label) ?? 0) + 1), new Map());
  return [...counts.keys()].toSorted((a, b) => (a === none) - (b === none) || counts.get(b) - counts.get(a) || a.localeCompare(b));
}

/** none が null の軸は、値の無いリソースを値なしのままにする */
function facet(key, label, ids, labelsOf, none = NONE) {
  const values = Object.fromEntries(ids.map((id) => [id, labelsOf(id).length || none === null ? labelsOf(id) : [none]]));
  return { key, label, order: byCount(values, none), values };
}

/**
 * @param {object[]} nodes 索引に出すノード（表示の情報を足したもの）
 * @param {{ sections: { key: string, label: string }[], labels: Record<string, string>, outside: string, isNetwork: (id: string) => boolean, parents: Record<string, string>, nameOf: (id: string) => string, regionOf: (id: string) => string, accountOf: (id: string) => string, firewalls: Record<string, string[]>, roles: Record<string, string[]>, findings: object[] }} facts
 *   labels は軸の呼び方（クラウドごとの表）、outside はネットワークの外の呼び方
 * @returns {Array<{ key: string, label: string, order: string[], values: Record<string, string[]> }>}
 */
export function indexFacets(nodes, { sections, labels, outside, isNetwork, parents, nameOf, regionOf, accountOf, firewalls, roles, findings }) {
  const ids = nodes.map((n) => n.id);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const sectionLabel = new Map(sections.map((s) => [s.key, s.label]));
  // ネットワークと、その中の層。ネットワーク自身はネットワークの見出しに入れる
  const placeOf = (id) => {
    const chain = [];
    for (let cur = id; cur; cur = parents[cur]) chain.push(cur);
    const network = chain.find(isNetwork);
    if (!network) return [];
    const tier = chain[chain.indexOf(network) - 1];
    return [tier && tier !== id ? `${nameOf(network)} / ${nameOf(tier)}` : nameOf(network)];
  };
  const findingsOf = Map.groupBy(findings, (x) => x.target);
  const severities = (id) => [...new Set((findingsOf.get(id) ?? []).map((x) => SEVERITY_LABEL[x.severity]))];
  const section = facet('section', '機能', ids, (id) => [sectionLabel.get(nodeById.get(id).section)]);
  return [
    // 機能の順は決まった順
    { ...section, order: sections.map((s) => s.label).filter((label) => section.order.includes(label)) },
    facet('kind', '種類', ids, (id) => [nodeById.get(id).kind]),
    facet('place', labels.place, ids, placeOf, outside),
    facet('region', labels.region, ids, (id) => [regionOf(id)]),
    facet('account', labels.account, ids, (id) => [accountOf(id)]),
    facet('firewall', labels.firewall, ids, (id) => firewalls[id] ?? []),
    facet('role', labels.role, ids, (id) => roles[id] ?? []),
    facet('finding', '問題', ids, severities, null),
  ];
}
