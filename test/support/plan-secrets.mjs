const MIN_SECRET_LENGTH = 6;

function* resourcesOf(module) {
  if (!module) return;
  yield* module.resources ?? [];
  for (const child of module.child_modules ?? []) yield* resourcesOf(child);
}

function stringsIn(node) {
  if (typeof node === 'string') return [node];
  if (node == null || typeof node !== 'object') return [];
  return Object.values(node).flatMap(stringsIn);
}

function withEmbeddedJson(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? [value, ...stringsIn(parsed)] : [value];
  } catch {
    return [value];
  }
}

function split(values, mask, out) {
  if (mask === true) {
    out.hidden.push(...stringsIn(values).flatMap(withEmbeddedJson));
    return out;
  }
  if (values == null || typeof values !== 'object') {
    if (typeof values === 'string') out.shown.push(values);
    return out;
  }
  Object.keys(values).forEach((key) => split(values[key], mask?.[key], out));
  return out;
}

export function secretsOf(plan) {
  const resources = [...resourcesOf(plan.planned_values?.root_module), ...resourcesOf(plan.prior_state?.values?.root_module)];
  const { hidden, shown } = resources.reduce((out, r) => split(r.values, r.sensitive_values, out), { hidden: [], shown: [] });
  const sensitiveVariables = Object.entries(plan.configuration?.root_module?.variables ?? {}).filter(([, v]) => v.sensitive).map(([name]) => plan.variables?.[name]?.value);
  const published = shown.join('\n');
  return [...new Set([...hidden, ...sensitiveVariables.filter((v) => typeof v === 'string')])].filter((s) => s.length >= MIN_SECRET_LENGTH && !published.includes(s));
}
