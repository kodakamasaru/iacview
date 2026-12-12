const OPEN_STATES = new Set(['public', 'unknown']);

const WIDE_TARGETS = new Set(['unknown', 'all']);

export function summaryOf(facts) {
  const grants = facts.relations.filter((r) => r.type === 'grant');
  return {
    exposure: new Map(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure])),
    granted: new Set(grants.map((r) => r.from)),
    targets: new Map(grants.map((r) => [`${r.from} → ${r.to}`, r])),
    wide: new Set(grants.filter((r) => WIDE_TARGETS.has(r.detail?.scope?.targets)).map((r) => r.from)),
    ids: new Set(facts.resources.map((r) => r.id)),
  };
}

export function weakened(base, facts, { targets = false } = {}) {
  const after = summaryOf(facts);
  const unread = (facts.meta.unreadModules ?? []).length > 0;
  const gone = (id) => !after.ids.has(id) && unread;
  const exposure = [...base.exposure].filter(([id, state]) => OPEN_STATES.has(state) && !OPEN_STATES.has(after.exposure.get(id)) && !gone(id)).map(([id, state]) => `${id}: ${state} → ${after.exposure.get(id) ?? '無し'}`);
  const grants = [...base.granted].filter((id) => !after.granted.has(id) && !gone(id)).map((id) => `${id}: 権限が消えた`);
  const hiddenExternal = (from, to) => to.startsWith('external:') && after.targets.has(`${from} → external:********`);
  const lost = [...base.targets]
    .filter(([key, { from, to }]) => after.granted.has(from) && !after.targets.has(key) && !after.wide.has(from) && !gone(from) && !gone(to) && !hiddenExternal(from, to))
    .map(([key]) => `${key}: 権限が消えた`);
  return [...exposure, ...grants, ...(targets ? lost : [])];
}

const LOST_PRINCIPAL = /^principal:(?:user:)?(.+): 権限が消えた$/;

export function principalIdChangedByUnreadName(found, unreadValue) {
  const name = found.match(LOST_PRINCIPAL)?.[1];
  return name !== undefined && JSON.stringify(unreadValue).includes(name);
}

export function* positions(node, isLeaf = () => false, path = []) {
  if (path.length) yield path;
  if (node == null || typeof node !== 'object' || isLeaf(node)) return;
  for (const [key, value] of Object.entries(node)) yield* positions(value, isLeaf, [...path, Array.isArray(node) ? Number(key) : key]);
}

export const valueOf = (tree, path) => path.reduce((node, key) => node?.[key], tree);

export function setAt(tree, path, value) {
  const parent = path.slice(0, -1).reduce((node, key, i) => (node[key] ??= typeof path[i + 1] === 'number' ? [] : {}), tree);
  if (value === undefined && !Array.isArray(parent)) delete parent[path.at(-1)];
  else parent[path.at(-1)] = value;
}

export function checkAll(base, cases, options) {
  const summary = summaryOf(base);
  const problems = [];
  let count = 0;
  for (const { label, extract } of cases) {
    count += 1;
    try {
      problems.push(...weakened(summary, extract(), options).map((found) => `${label}: ${found}`));
    } catch (error) {
      problems.push(`${label}: 落ちた ${error.message}`);
    }
  }
  return { count, problems };
}
