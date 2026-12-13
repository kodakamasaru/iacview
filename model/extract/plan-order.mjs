const addressOrder = new Intl.Collator('en', { numeric: true }).compare;

const byAddress = (items = []) => items.toSorted((a, b) => addressOrder(a.address ?? '', b.address ?? ''));

const sortedKeys = (object = {}) => Object.fromEntries(Object.keys(object).toSorted(addressOrder).map((key) => [key, object[key]]));

function stateModule(mod) {
  if (!mod) return mod;
  return { ...mod, resources: byAddress(mod.resources), child_modules: byAddress(mod.child_modules).map(stateModule) };
}

function configModule(mod) {
  if (!mod) return mod;
  const calls = sortedKeys(mod.module_calls);
  return { ...mod, resources: byAddress(mod.resources), module_calls: Object.fromEntries(Object.entries(calls).map(([name, call]) => [name, { ...call, module: configModule(call.module) }])) };
}

export function inAddressOrder(plan) {
  return {
    ...plan,
    ...(plan.planned_values ? { planned_values: { ...plan.planned_values, root_module: stateModule(plan.planned_values.root_module) } } : {}),
    ...(plan.prior_state?.values ? { prior_state: { ...plan.prior_state, values: { ...plan.prior_state.values, root_module: stateModule(plan.prior_state.values.root_module) } } } : {}),
    ...(plan.resource_changes ? { resource_changes: byAddress(plan.resource_changes) } : {}),
    ...(plan.configuration?.root_module ? { configuration: { ...plan.configuration, root_module: configModule(plan.configuration.root_module) } } : {}),
  };
}
