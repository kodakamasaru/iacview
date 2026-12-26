import { readFileSync, statSync } from 'node:fs';
import { cloudformation } from './cloudformation/index.mjs';
import { arm } from './arm/index.mjs';
import { publicVariable, sensitiveInputs } from '../model/extract/secrets/sensitive.mjs';
import { inputError, terraform } from './terraform/terraform.mjs';
import { terragrunt } from './terragrunt/terragrunt.mjs';
import { pulumi } from './pulumi/index.mjs';
import { wrangler } from './wrangler/index.mjs';

export { inputError };

const FRONTENDS = Object.freeze([terraform, pulumi, arm, cloudformation, terragrunt, wrangler]);

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const STACK_FIELDS = new Set(['name', 'plan', 'inputs', 'unreadModules']);
const ZIP_MAGIC = Buffer.from('PK\x03\x04', 'latin1');
const UTF16_BOM = Buffer.from([0xff, 0xfe]);

function decoded(buffer) {
  if (buffer.subarray(0, 2).equals(UTF16_BOM)) return buffer.toString('utf16le', 2);
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

function readText(buffer, label) {
  if (buffer.length === 0) throw inputError(label, '空のファイル');
  if (buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) throw inputError(label, 'バイナリの plan');
  return decoded(buffer);
}

const nested = (name, address) => (address ? `module.${name}.${address}` : `module.${name}`);

function inlineVariables(expr, variables) {
  if (Array.isArray(expr)) return expr.map((e) => inlineVariables(e, variables));
  if (expr == null || typeof expr !== 'object') return expr;
  if (!Array.isArray(expr.references)) return Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, inlineVariables(v, variables)]));
  const value = expr.references.map((r) => variables(r.replace(/^var\./, ''))).find((v) => typeof v === 'string');
  return value === undefined ? expr : { constant_value: value };
}

const stackProviderKey = (name, key) => `${nested(name)}:${key}`;

function scopeProviders(name, config = {}) {
  return {
    ...config,
    resources: (config.resources ?? []).map((r) => (r.provider_config_key ? { ...r, provider_config_key: stackProviderKey(name, r.provider_config_key) } : r)),
    module_calls: Object.fromEntries(Object.entries(config.module_calls ?? {}).map(([k, call]) => [k, { ...call, module: scopeProviders(name, call.module) }])),
  };
}

function mergeScanned(stacks) {
  const fields = [...new Set(stacks.flatMap((s) => Object.keys(s).filter((k) => !STACK_FIELDS.has(k))))];
  const merged = (field) => Object.fromEntries(stacks.flatMap((s) => Object.entries(s[field] ?? {}).map(([address, v]) => [nested(s.name, address), v])));
  return Object.fromEntries(['sources', ...fields].map((field) => [field, merged(field)]));
}

export function mergeStacks(stacks) {
  if (stacks.length === 1) {
    const { name: _name, inputs: _inputs, ...stack } = stacks[0];
    return { sources: {}, unreadModules: [], ...stack };
  }
  const invalid = stacks.map((s) => s.name).find((name, i, names) => !/^[\w-]+$/.test(name) || names.indexOf(name) !== i);
  if (invalid !== undefined) throw new Error(`スタックの名前が重複または不正: ${invalid}`);
  const prefixed = (name, r) => ({ ...r, stack: name, address: nested(name, r.address), module_address: nested(name, r.module_address) });
  const prefixModule = (name, mod) => ({
    ...mod,
    address: nested(name, mod?.address),
    resources: (mod?.resources ?? []).map((r) => prefixed(name, r)),
    child_modules: (mod?.child_modules ?? []).map((c) => prefixModule(name, c)),
  });
  const providersOf = (s) => Object.entries(s.plan.configuration?.provider_config ?? {}).map(([key, p]) => [key, { ...p, expressions: inlineVariables(p.expressions, (name) => publicVariable(s.plan, name)) }]);
  const [primary] = stacks;
  const unscopedForPrimaryRegion = providersOf(primary);
  const scopedPerStack = stacks.flatMap((s) => providersOf(s).map(([key, p]) => [stackProviderKey(s.name, key), p]));
  const plan = {
    ...primary.plan,
    variables: {},
    sensitive_strings: stacks.flatMap((s) => sensitiveInputs(s.plan)),
    resource_changes: stacks.flatMap((s) => (s.plan.resource_changes ?? []).map((c) => prefixed(s.name, c))),
    configuration: {
      provider_config: Object.fromEntries([...unscopedForPrimaryRegion, ...scopedPerStack]),
      root_module: { module_calls: Object.fromEntries(stacks.map((s) => [s.name, { expressions: s.inputs ?? {}, module: scopeProviders(s.name, s.plan.configuration?.root_module) }])) },
    },
    planned_values: { root_module: { child_modules: stacks.map((s) => prefixModule(s.name, s.plan.planned_values?.root_module)) } },
    prior_state: { values: { root_module: { child_modules: stacks.filter((s) => s.plan.prior_state).map((s) => prefixModule(s.name, s.plan.prior_state.values?.root_module)) } } },
  };
  return { plan, ...mergeScanned(stacks), unreadModules: stacks.flatMap((s) => (s.unreadModules ?? []).map((m) => nested(s.name, m))) };
}

export function readStack(path, dir, content) {
  const isDirectory = !content && statSync(path).isDirectory();
  const text = isDirectory ? '' : readText(content ?? readFileSync(path), path);
  const input = { path, text, doc: parseJson(text), dir, isDirectory };
  const frontend = FRONTENDS.find((candidate) => candidate.detect(input));
  if (!frontend) throw inputError(path, `対応していない${isDirectory ? 'ディレクトリ' : '入力'}`);
  const result = frontend.read(input);
  if (!result.stacks) return result;
  const merged = mergeStacks(result.stacks);
  return { ...merged, unreadModules: [...merged.unreadModules, ...(result.unread ?? [])] };
}
