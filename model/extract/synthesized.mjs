const INHERITED = ['providerKey', 'stack', 'modulePath', 'conditional'];

export function synthesized(origin, { address, type, values, ...extra }) {
  const inherited = Object.fromEntries(INHERITED.filter((key) => origin[key] !== undefined).map((key) => [key, origin[key]]));
  return Object.freeze({
    address,
    blockKey: address,
    modulePath: '',
    type,
    name: address.split('.').at(-1),
    mode: 'managed',
    expressions: {},
    values,
    unknown: {},
    keyNamed: new Set(),
    soleTargets: new Set(),
    valueTargets: new Set(),
    unreadExpressions: new Set(),
    ...inherited,
    ...extra,
    origin: origin.address,
  });
}

export function preparedBy(cloud, index) {
  const prepared = cloud.prepare(index);
  const orphans = [...prepared.values()].filter((r) => !index.has(r.address) && !prepared.has(r.origin)).map((r) => r.address);
  if (orphans.length) throw new Error(`元のリソースの無い合成リソース: ${orphans.join(', ')}`);
  return prepared;
}
