import { positions, setAt, valueOf } from './unread-invariant.mjs';

function walkResources(mod) {
  return mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(walkResources)] : [];
}

function mark(tree, path) {
  if (!path.some((_, i) => valueOf(tree, path.slice(0, i)) === true)) setAt(tree, path, true);
}

const OMITTED = undefined;
const NULL_KEEPS_LATER_ELEMENTS_AT_THEIR_INDEX = null;
const isArrayElement = (path) => typeof path.at(-1) === 'number';

// https://github.com/hashicorp/web-unified-docs/blob/main/content/terraform/v1.17.x/docs/internals/json-format.mdx
export const PLAN_MUTATIONS_AS_TERRAFORM_SHOW_JSON = Object.freeze({
  after_unknown(resource, change, path) {
    const unknown = isArrayElement(path) ? NULL_KEEPS_LATER_ELEMENTS_AT_THEIR_INDEX : OMITTED;
    setAt(resource.values, path, unknown);
    setAt(change.change.after, path, unknown);
    mark((change.change.after_unknown ??= {}), path);
  },
  sensitive(resource, change, path) {
    mark((resource.sensitive_values ??= {}), path);
    mark((change.change.after_sensitive ||= {}), path);
  },
});

// https://github.com/hashicorp/web-unified-docs/blob/main/content/terraform/v1.17.x/docs/internals/json-format.mdx
function forgetConstantAsUnreadValueHasNone(expressions, path) {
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

const canBeUnread = (values, config, path) => valueOf(values, path) != null || config?.expressions?.[path[0]] !== undefined;

function configOf(root, address) {
  const parts = address.replace(/\[.*?\]/g, '').split('.');
  const calls = parts.slice(0, -2).filter((_, i) => i % 2 === 1);
  const mod = calls.reduce((node, call) => node?.module_calls?.[call]?.module, root);
  return { calls, config: mod?.resources?.find((r) => r.address === parts.slice(-2).join('.')) };
}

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
  PLAN_MUTATIONS_AS_TERRAFORM_SHOW_JSON[kind](target, changed, path);
  const newConfig = config && structuredClone(config);
  if (newConfig) forgetConstantAsUnreadValueHasNone(newConfig.expressions, path);
  return {
    ...plan,
    configuration: { ...plan.configuration, root_module: withConfig(plan.configuration.root_module, calls, config, newConfig) },
    planned_values: { ...plan.planned_values, root_module: withResource(plan.planned_values.root_module, resource, target) },
    resource_changes: [...(plan.resource_changes ?? []).filter((c) => c !== change), changed],
  };
}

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
