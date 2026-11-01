// 読めない値の性質の検査（テスト用）: plan の planned_values の 1 位置を、apply まで決まらない値に変える。
// 変え方は terraform show -json と同じ。値から消し（配列の要素は null を残し）、after_unknown の同じ位置を true にする。
// 未確定の値に定数は書かれないので、その位置を含む定数の式は、値の読めない式（references が空）にする。

const isTree = (value) => value !== null && typeof value === 'object';

function walkResources(mod) {
  return mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(walkResources)] : [];
}

/** 値の木の中のすべての位置。パスは鍵の配列 */
function* positionsIn(tree, path = []) {
  for (const key of Object.keys(tree)) {
    const at = [...path, Array.isArray(tree) ? Number(key) : key];
    yield at;
    if (isTree(tree[key])) yield* positionsIn(tree[key], at);
  }
}

const parentAt = (tree, path) => path.slice(0, -1).reduce((cur, key) => cur?.[key], tree);

/** after_unknown の path を true にする。途中の形は値に合わせて作る。親が true なら、それより細かくは書けない */
function markUnknown(mask, values, path) {
  const copy = Array.isArray(values) ? [...(Array.isArray(mask) ? mask : values.map(() => false))] : { ...(mask ?? {}) };
  const [key, ...rest] = path;
  copy[key] = rest.length ? markUnknown(copy[key] || undefined, values[key], rest) : true;
  return copy;
}

function withoutPosition(values, path) {
  const [key, ...rest] = path;
  if (rest.length) {
    const child = withoutPosition(values[key], rest);
    return Array.isArray(values) ? values.with(key, child) : { ...values, [key]: child };
  }
  if (Array.isArray(values)) return values.with(key, null);
  const { [key]: _, ...others } = values;
  return others;
}

/**
 * @param {object} plan terraform show -json の出力
 * @returns {Generator<{ label: string, value: unknown, plan: object }>} 1 位置ずつ読めなくした plan と、消した値。元の plan は変えない
 */
export function* unknownPositions(plan) {
  for (const resource of walkResources(plan.planned_values?.root_module)) {
    const change = plan.resource_changes?.find((c) => c.address === resource.address);
    for (const path of positionsIn(resource.values ?? {})) {
      if (parentAt(resource.values, path) == null) continue;
      const values = withoutPosition(resource.values, path);
      const after_unknown = markUnknown(change?.change?.after_unknown, resource.values, path);
      const changed = { ...(change ?? { address: resource.address, type: resource.type, name: resource.name, mode: resource.mode }), change: { ...change?.change, after: values, after_unknown } };
      yield {
        label: `${resource.address}.${path.join('.')}`,
        value: path.reduce((cur, key) => cur[key], resource.values),
        plan: {
          ...plan,
          configuration: withoutConstant(plan.configuration, resource.address, path),
          planned_values: replaceResource(plan.planned_values, resource, values),
          resource_changes: [...(plan.resource_changes ?? []).filter((c) => c !== change), changed],
        },
      };
    }
  }
}

/** path を含む定数の式を、値の読めない式にする。ルートのモジュールのリソースだけを見る */
function withoutConstant(configuration, address, path) {
  const copy = structuredClone(configuration);
  let expr = copy?.root_module?.resources?.find((r) => r.address === address.replace(/\[.*?\]/g, ''))?.expressions;
  for (const key of path) {
    if (expr == null || typeof expr !== 'object' || 'constant_value' in expr) break;
    expr = expr[key];
  }
  if (expr != null && 'constant_value' in expr) {
    delete expr.constant_value;
    expr.references ??= [];
  }
  return copy;
}

function replaceResource(planned, resource, values) {
  const inModule = (mod) => ({
    ...mod,
    ...(mod.resources ? { resources: mod.resources.map((r) => (r === resource ? { ...r, values } : r)) } : {}),
    ...(mod.child_modules ? { child_modules: mod.child_modules.map(inModule) } : {}),
  });
  return { ...planned, root_module: inModule(planned.root_module) };
}
