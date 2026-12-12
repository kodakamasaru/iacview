export const constant = (value) => ({ constant_value: value });
export const reference = (...refs) => ({ references: refs.flat() });

const REQUIRED = 'required';
const OPTIONAL = 'optional';

const STACK_FIELDS = Object.freeze({
  resources: REQUIRED,
  generatedFrom: OPTIONAL,
  version: OPTIONAL,
  providers: OPTIONAL,
});

const RESOURCE_FIELDS = Object.freeze({
  type: REQUIRED,
  name: REQUIRED,
  label: OPTIONAL,
  mode: OPTIONAL,
  providerKey: OPTIONAL,
  conditional: OPTIONAL,
  expressions: OPTIONAL,
  values: OPTIONAL,
  unknown: OPTIONAL,
  sensitive: OPTIONAL,
});

const MODES = new Set(['managed', 'data']);

function checked(fields, object, what) {
  const missing = Object.keys(fields).filter((key) => fields[key] === REQUIRED && object[key] === undefined);
  const unknown = Object.keys(object).filter((key) => !Object.hasOwn(fields, key));
  if (missing.length || unknown.length) throw new Error(`中間形の${what}の形の不一致 ${JSON.stringify({ missing, unknown })}`);
  return object;
}

function checkedResource(resource) {
  checked(RESOURCE_FIELDS, resource, 'リソース');
  if (resource.mode !== undefined && !MODES.has(resource.mode)) throw new Error(`中間形のリソースの不明な mode ${resource.mode}`);
  return resource;
}

const addressOf = ({ type, name, mode }) => `${mode === 'data' ? 'data.' : ''}${type}.${name}`;

function entry(resource) {
  const { type, name, label, mode = 'managed', providerKey, conditional } = resource;
  return { address: addressOf(resource), type, name: label ?? name, mode, ...(providerKey ? { provider_config_key: providerKey } : {}), ...(conditional ? { conditional } : {}) };
}

export function toPlan(stack) {
  const { resources, generatedFrom, version, providers = {} } = checked(STACK_FIELDS, stack, 'スタック');
  resources.forEach(checkedResource);
  return {
    generated_from: generatedFrom,
    terraform_version: version,
    variables: {},
    configuration: { provider_config: providers, root_module: { resources: resources.map((r) => ({ ...entry(r), expressions: r.expressions ?? {} })) } },
    planned_values: { root_module: { resources: resources.map((r) => ({ ...entry(r), values: r.values ?? {}, ...(r.sensitive ? { sensitive_values: r.sensitive } : {}) })) } },
    resource_changes: resources.filter((r) => r.unknown).map((r) => ({ ...entry(r), change: { after: r.values ?? {}, after_unknown: r.unknown } })),
  };
}
