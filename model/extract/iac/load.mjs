// 入口の選択: ファイルの中身から IaC を判別し、中間形にする。IaC を足すときは、ここに 1 行足す。
//   入口の形: { id, detect({ path, text, doc, isDirectory }), read({ path, text, doc, dir, isDirectory }) → { plan, sources, ...scanned } | { stacks } }
//   doc は JSON として読めたときの中身。読めなければ null（YAML などは text から読む）。ディレクトリなら text は空
//   複数のスタックを読んだ入口は { stacks, unread? } を返し、mergeStacks でまとめる。unread はアドレスではない未読の名前
import { readFileSync, statSync } from 'node:fs';
import { cloudformation } from './cloudformation/index.mjs';
import { arm } from './arm/index.mjs';
import { publicVariable, sensitiveInputs } from '../plan.mjs';
import { inputError, terraform } from './terraform.mjs';
import { terragrunt } from './terragrunt.mjs';
import { pulumi } from './pulumi/index.mjs';

export { inputError };

export const FRONTENDS = Object.freeze([terraform, pulumi, arm, cloudformation, terragrunt]);

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const STACK_FIELDS = new Set(['name', 'plan', 'inputs', 'unreadModules', 'notes']);
const ZIP_MAGIC = Buffer.from('PK\x03\x04', 'latin1');
const UTF16_BOM = Buffer.from([0xff, 0xfe]);

/** Windows のツールが書く JSON には BOM が付き、PowerShell 5 のリダイレクトは UTF-16 になる */
function decoded(buffer) {
  if (buffer.subarray(0, 2).equals(UTF16_BOM)) return buffer.toString('utf16le', 2);
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

function readText(buffer, label) {
  if (buffer.length === 0) throw inputError(label, '空のファイル');
  if (buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) throw inputError(label, 'バイナリの plan');
  return decoded(buffer);
}

/** スタックの中のアドレスを、モジュールの中のアドレスにする。ルートは '' */
const nested = (name, address) => (address ? `module.${name}.${address}` : `module.${name}`);

/** provider の変数は、スタックを出ると値が引けなくなるので、値に置き換える */
function inlineVariables(expr, variables) {
  if (Array.isArray(expr)) return expr.map((e) => inlineVariables(e, variables));
  if (expr == null || typeof expr !== 'object') return expr;
  if (!Array.isArray(expr.references)) return Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, inlineVariables(v, variables)]));
  const value = expr.references.map((r) => variables(r.replace(/^var\./, ''))).find((v) => typeof v === 'string');
  return value === undefined ? expr : { constant_value: value };
}

/** スタックごとに provider を分ける。同じキー（aws）でもリージョンやアカウントが違う */
const stackProviderKey = (name, key) => `${nested(name)}:${key}`;

function scopeProviders(name, config = {}) {
  return {
    ...config,
    resources: (config.resources ?? []).map((r) => (r.provider_config_key ? { ...r, provider_config_key: stackProviderKey(name, r.provider_config_key) } : r)),
    module_calls: Object.fromEntries(Object.entries(config.module_calls ?? {}).map(([k, call]) => [k, { ...call, module: scopeProviders(name, call.module) }])),
  };
}

/** scanStack の結果を、スタックごとのキーのまま 1 つにする。sources、locals、dynamics などのキーはすべてアドレス */
function mergeScanned(stacks) {
  const fields = [...new Set(stacks.flatMap((s) => Object.keys(s).filter((k) => !STACK_FIELDS.has(k))))];
  const merged = (field) => Object.fromEntries(stacks.flatMap((s) => Object.entries(s[field] ?? {}).map(([address, v]) => [nested(s.name, address), v])));
  return Object.fromEntries(['sources', ...fields].map((field) => [field, merged(field)]));
}

/**
 * 複数のスタックを 1 つの中間形にまとめる。各スタックはモジュール（module.<name>）として入れる。
 * スタックをまたぐ参照は、inputs に書かれていればそれをたどり、無ければ ID や ARN の文字列の完全一致で解決される。名前では解決しない
 * @param {Array<{ name: string, plan: object, sources?: object, inputs?: Record<string, object>, unreadModules?: string[] }>} stacks
 *   inputs はスタックの変数に渡す式（module.<name>.<output> で別のスタックを指す）
 */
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
  const first = stacks[0].plan;
  const plan = {
    ...first,
    variables: {},
    sensitive_strings: stacks.flatMap((s) => sensitiveInputs(s.plan)),
    resource_changes: stacks.flatMap((s) => (s.plan.resource_changes ?? []).map((c) => prefixed(s.name, c))),
    configuration: {
      // スタックの中のキーのままの provider は、最初のスタックのもの（主リージョンを読むのに使う）
      provider_config: Object.fromEntries([...providersOf(stacks[0]), ...stacks.flatMap((s) => providersOf(s).map(([key, p]) => [stackProviderKey(s.name, key), p]))]),
      root_module: { module_calls: Object.fromEntries(stacks.map((s) => [s.name, { expressions: s.inputs ?? {}, module: scopeProviders(s.name, s.plan.configuration?.root_module) }])) },
    },
    planned_values: { root_module: { child_modules: stacks.map((s) => prefixModule(s.name, s.plan.planned_values?.root_module)) } },
    prior_state: { values: { root_module: { child_modules: stacks.filter((s) => s.plan.prior_state).map((s) => prefixModule(s.name, s.plan.prior_state.values?.root_module)) } } },
  };
  return { plan, ...mergeScanned(stacks), unreadModules: stacks.flatMap((s) => (s.unreadModules ?? []).map((m) => nested(s.name, m))) };
}

/**
 * ファイルかディレクトリを読み、対応する入口で中間形にする
 * @param {string} path
 * @param {string} [dir]
 * @param {Buffer} [content] 標準入力の中身。path はエラーに出す名前になる
 */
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
