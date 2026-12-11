export const constant = (value) => ({ constant_value: value });
export const reference = (...refs) => ({ references: refs.flat() });

export function toPlan({ resources, generatedFrom, version, providers = {}, variables = {} }) {
  const entry = ({ type, name, label, mode = 'managed', providerKey, conditional }) => ({ address: `${mode === 'data' ? 'data.' : ''}${type}.${name}`, type, name: label ?? name, mode, ...(providerKey ? { provider_config_key: providerKey } : {}), ...(conditional ? { conditional } : {}) });
  return {
    generated_from: generatedFrom,
    terraform_version: version,
    variables,
    configuration: { provider_config: providers, root_module: { resources: resources.map((r) => ({ ...entry(r), expressions: r.expressions ?? {} })) } },
    planned_values: { root_module: { resources: resources.map((r) => ({ ...entry(r), values: r.values ?? {}, ...(r.sensitive ? { sensitive_values: r.sensitive } : {}) })) } },
    resource_changes: resources.filter((r) => r.unknown).map((r) => ({ ...entry(r), change: { after: r.values ?? {}, after_unknown: r.unknown } })),
  };
}
