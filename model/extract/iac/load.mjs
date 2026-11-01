// 入口の選択: ファイルの中身から IaC を判別し、中間形にする。IaC を足すときは、ここに 1 行足す。
//   入口の形: { id, detect({ path, text, doc, isDirectory }), read({ path, text, doc, dir, isDirectory }) → { plan, sources, ...scanned } | { stacks } }
//   doc は JSON として読めたときの中身。読めなければ null（YAML などは text から読む）。ディレクトリなら text は空
//   複数のスタックを読んだ入口は stacks を返し、mergeStacks でまとめる
import { readFileSync, statSync } from 'node:fs';
import { cloudformation } from './cloudformation/index.mjs';
import { terraform } from './terraform.mjs';
import { pulumi } from './pulumi/index.mjs';

export const FRONTENDS = Object.freeze([terraform, pulumi, cloudformation]);

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 複数のスタックを 1 つの中間形にまとめる。各スタックはモジュール（module.<name>）として入れる。
 * スタックをまたぐ参照は、ID や ARN の文字列の一致で解決される
 * @param {Array<{ name: string, plan: object, sources?: object }>} stacks
 */
export function mergeStacks(stacks) {
  if (stacks.length === 1) return { plan: stacks[0].plan, sources: stacks[0].sources ?? {}, unreadModules: stacks[0].unreadModules ?? [] };
  const childAddress = (name) => `module.${name}`;
  const prefixed = (name, r) => ({ ...r, address: `${childAddress(name)}.${r.address}` });
  const prefixModule = (name, mod) => ({
    ...mod,
    address: mod?.address ? `${childAddress(name)}.${mod.address}` : childAddress(name),
    resources: (mod?.resources ?? []).map((r) => prefixed(name, r)),
    child_modules: (mod?.child_modules ?? []).map((c) => prefixModule(name, c)),
  });
  const first = stacks[0].plan;
  const plan = {
    ...first,
    variables: Object.assign({}, ...stacks.map((s) => s.plan.variables)),
    resource_changes: stacks.flatMap((s) => (s.plan.resource_changes ?? []).map((c) => prefixed(s.name, c))),
    configuration: {
      provider_config: Object.assign({}, ...stacks.map((s) => s.plan.configuration?.provider_config)),
      root_module: { module_calls: Object.fromEntries(stacks.map((s) => [s.name, { expressions: {}, module: s.plan.configuration?.root_module ?? {} }])) },
    },
    planned_values: { root_module: { child_modules: stacks.map((s) => prefixModule(s.name, s.plan.planned_values?.root_module)) } },
    prior_state: { values: { root_module: { child_modules: stacks.filter((s) => s.plan.prior_state).map((s) => prefixModule(s.name, s.plan.prior_state.values?.root_module)) } } },
  };
  const sources = Object.fromEntries(stacks.flatMap((s) => Object.entries(s.sources ?? {}).map(([k, v]) => [`${childAddress(s.name)}.${k}`, v])));
  return { plan, sources, unreadModules: stacks.flatMap((s) => s.unreadModules ?? []) };
}

/** ファイルを読み、対応する入口で中間形にする */
export function readStack(path, dir) {
  const isDirectory = statSync(path).isDirectory();
  const text = isDirectory ? '' : readFileSync(path, 'utf8');
  const input = { path, text, doc: parseJson(text), dir, isDirectory };
  const frontend = FRONTENDS.find((candidate) => candidate.detect(input));
  if (!frontend) throw new Error(`${path}: 対応していない入力`);
  const result = frontend.read(input);
  return result.stacks ? mergeStacks(result.stacks) : result;
}
