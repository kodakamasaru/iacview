const SEVERITY_LABEL = Object.freeze({ error: 'エラー', warning: '警告', unevaluated: '未評価' });
const NONE = 'なし';

function byCount(values, none) {
  const counts = Object.values(values).flat().reduce((acc, label) => acc.set(label, (acc.get(label) ?? 0) + 1), new Map());
  return [...counts.keys()].toSorted((a, b) => (a === none) - (b === none) || counts.get(b) - counts.get(a) || a.localeCompare(b));
}

function facet(key, label, ids, labelsOf, none = NONE) {
  const values = Object.fromEntries(ids.map((id) => [id, labelsOf(id).length || none === null ? labelsOf(id) : [none]]));
  return { key, label, order: byCount(values, none), values };
}

export function indexFacets(nodes, { sections, labels, outside, isNetwork, parents, nameOf, regionOf, accountOf, firewalls, roles, findings }) {
  const ids = nodes.map((n) => n.id);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const sectionLabel = new Map(sections.map((s) => [s.key, s.label]));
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
