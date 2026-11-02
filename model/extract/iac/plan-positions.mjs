// 読めない値の性質の検査（テスト用）: plan の planned_values の 1 位置を、読めない値に変える。
// 変え方は terraform show -json と同じ。位置の回し方は unread-invariant.mjs の positions で、どの入口でも同じ。
//   after_unknown : 値から消し（配列の要素は null を残し）、after_unknown の同じ位置を true にする
//   sensitive     : 値は残し、sensitive_values と after_sensitive の同じ位置を true にする
// 未確定の値に定数は書かれないので、その位置を含む定数の式は、値の読めない式（references が空）にする。
// 1 位置ごとに plan 全体を複製すると遅いので、壊すリソースだけを複製し、ほかは元の plan を共有する。
import { positions, setAt, valueOf } from './unread-invariant.mjs';

function walkResources(mod) {
  return mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(walkResources)] : [];
}

/** 同じパスに true を書く。親が true なら、それより細かくは書けない */
function mark(tree, path) {
  if (!path.some((_, i) => valueOf(tree, path.slice(0, i)) === true)) setAt(tree, path, true);
}

export const PLAN_MUTATIONS = Object.freeze({
  after_unknown(resource, change, path) {
    const removed = typeof path.at(-1) === 'number' ? null : undefined;
    setAt(resource.values, path, removed);
    setAt(change.change.after, path, removed);
    mark((change.change.after_unknown ??= {}), path);
  },
  sensitive(resource, change, path) {
    mark((resource.sensitive_values ??= {}), path);
    mark((change.change.after_sensitive ||= {}), path);
  },
});

/** 式の中でそのパスを含む定数を、値の読めない式にする */
function forgetConstant(expressions, path) {
  let node = expressions;
  for (const key of path) {
    if (node == null || typeof node !== 'object' || 'constant_value' in node) break;
    node = node[key];
  }
  if (node != null && 'constant_value' in node) {
    delete node.constant_value;
    node.references ??= [];
  }
}

/** 書かれていない属性の null は、値が無いと決まっている。読めなくなることがない */
const canBeUnread = (values, config, path) => valueOf(values, path) != null || config?.expressions?.[path[0]] !== undefined;

/** リソースの設定のアドレス。モジュールの設定は module_calls の下にある（module.a.aws_x.y → a の中の aws_x.y） */
function configOf(root, address) {
  const parts = address.replace(/\[.*?\]/g, '').split('.');
  const calls = parts.slice(0, -2).filter((_, i) => i % 2 === 1);
  const mod = calls.reduce((node, call) => node?.module_calls?.[call]?.module, root);
  return { calls, config: mod?.resources?.find((r) => r.address === parts.slice(-2).join('.')) };
}

/** 設定の木の、calls の先のモジュールの resources で config を replaced に置き換える。ほかは元のまま共有する */
function withConfig(mod, calls, config, replaced) {
  if (!calls.length) return { ...mod, resources: mod.resources?.map((r) => (r === config ? replaced : r)) };
  const [call, ...rest] = calls;
  const target = mod.module_calls[call];
  return { ...mod, module_calls: { ...mod.module_calls, [call]: { ...target, module: withConfig(target.module, rest, config, replaced) } } };
}

const withResource = (mod, resource, replaced) => ({
  ...mod,
  ...(mod.resources ? { resources: mod.resources.map((r) => (r === resource ? replaced : r)) } : {}),
  ...(mod.child_modules ? { child_modules: mod.child_modules.map((child) => withResource(child, resource, replaced)) } : {}),
});

function brokenPlan(plan, resource, { calls, config }, kind, path) {
  const target = structuredClone(resource);
  const change = plan.resource_changes?.find((c) => c.address === resource.address);
  const changed = { ...(change ?? { address: resource.address, type: resource.type, name: resource.name, mode: resource.mode }), change: { after: structuredClone(resource.values), ...structuredClone(change?.change) } };
  PLAN_MUTATIONS[kind](target, changed, path);
  const newConfig = config && structuredClone(config);
  if (newConfig) forgetConstant(newConfig.expressions, path);
  return {
    ...plan,
    configuration: { ...plan.configuration, root_module: withConfig(plan.configuration.root_module, calls, config, newConfig) },
    planned_values: { ...plan.planned_values, root_module: withResource(plan.planned_values.root_module, resource, target) },
    resource_changes: [...(plan.resource_changes ?? []).filter((c) => c !== change), changed],
  };
}

/**
 * @param {object} plan terraform show -json の出力。変えない
 * @param {keyof PLAN_MUTATIONS} kind 読めなくする方法
 * @param {(plan: object) => object} factsOf plan から正本を作る
 * @returns {Generator<{ label: string, value: unknown, extract: () => object }>} 1 位置ずつ。checkAll にそのまま渡せる
 */
export function* planPositions(plan, kind, factsOf) {
  for (const resource of walkResources(plan.planned_values?.root_module)) {
    const found = configOf(plan.configuration?.root_module, resource.address);
    for (const path of positions(resource.values ?? {})) {
      if (!canBeUnread(resource.values, found.config, path)) continue;
      yield {
        label: `${kind} ${resource.address}.${path.join('.')}`,
        value: valueOf(resource.values, path),
        extract: () => factsOf(brokenPlan(plan, resource, found, kind, path)),
      };
    }
  }
}
