// 入口（Terragrunt）: ディレクトリの中のユニット（terragrunt.hcl のあるディレクトリ）を、スタックとして読む。
// 各ユニットの plan は Terraform と同じ形なので、読み方は terraform.mjs に任せる。ここが持つのは 2 つだけ。
//   - ユニットの見つけ方。plan は terragrunt run --all --out-dir . --json-out-dir . -- plan が各ユニットに書く tfplan.json
//   - ユニットのつなぎ方。dependency の outputs は plan では文字列になるので、terragrunt.hcl の inputs から
//     スタックの呼び出しの式を作る。mock_outputs の値でも、実際の ID でも、同じ相手に解決できる
// include で親から受け取る dependency と inputs は読まない。その分は ID の一致でだけ解決する
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { blockEnd, parseTopLevelMap, stripComments } from '../terraform/source.mjs';
import { reference } from './intermediate.mjs';
import { terraform } from './terraform.mjs';

const UNIT_FILE = 'terragrunt.hcl';
const PLAN_FILES = Object.freeze(['tfplan.json', 'plan.json']);
const SKIPPED_DIRS = new Set(['.terragrunt-cache', '.terraform', '.git', 'node_modules']);
const GENERATED_STACK_DIR = '.terragrunt-stack';
// terragrunt が plan を実行したディレクトリの印。source が // 付きなら、キャッシュの中の深いところにある
const WORKING_DIR_MARK = '.terragrunt-module-manifest';

const DEPENDENCY = /^\s*dependency\s+"([\w-]+)"\s*\{/;
const CONFIG_PATH = /\bconfig_path\s*=\s*"([^"]+)"/;
const OUTPUT_REF = /\bdependency\.([\w-]+)\.outputs\.([\w-]+)/g;
const INPUTS_START = /^\s*inputs\s*=\s*\{\s*$/;
const INLINE_INPUTS = /^(\s*inputs\s*=\s*\{)(.*)\}\s*$/m;

const subdirs = (dir) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !SKIPPED_DIRS.has(e.name)).map((e) => join(dir, e.name));

function findUnits(dir) {
  return [...(existsSync(join(dir, UNIT_FILE)) ? [dir] : []), ...subdirs(dir).flatMap(findUnits)];
}

/** .terragrunt-cache の中で plan を実行したディレクトリ。source を変えると古いものが残るので、新しいものを使う */
function workingDir(unit) {
  const cache = join(unit, '.terragrunt-cache');
  if (!existsSync(cache)) return unit;
  const marked = (dir) => [...(existsSync(join(dir, WORKING_DIR_MARK)) ? [dir] : []), ...subdirs(dir).flatMap(marked)];
  const newest = marked(cache).sort((a, b) => statSync(join(b, WORKING_DIR_MARK)).mtimeMs - statSync(join(a, WORKING_DIR_MARK)).mtimeMs)[0];
  return newest ?? unit;
}

function unitName(root, unit) {
  const path = relative(root, unit).split(sep).filter((part) => part !== GENERATED_STACK_DIR).join('-');
  return (path || basename(resolve(unit))).replace(/[^\w-]/g, '-');
}

/** ユニットのディレクトリ → 名前。a-b と a/b のように同じ名前になるものは、パスの短いハッシュで区別する */
function unitNames(root, units) {
  const names = units.map((unit) => unitName(root, unit));
  const hashOf = (unit) => createHash('sha256').update(relative(root, unit)).digest('hex').slice(0, 8);
  return new Map(units.map((unit, i) => [unit, names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${names[i]}-${hashOf(unit)}`]));
}

/** dependency の名前 → 依存先のディレクトリ */
function dependencies(text, unit) {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, i) => {
      const name = line.match(DEPENDENCY)?.[1];
      const path = name && lines.slice(i, blockEnd(lines, i) + 1).join('\n').match(CONFIG_PATH)?.[1];
      return path ? [[name, resolve(unit, path.replace('${get_terragrunt_dir()}/', ''))]] : [];
    }),
  );
}

/** 括弧と文字列の外のカンマで分ける */
function splitEntries(text) {
  const entries = [''];
  let depth = 0;
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted) depth += { '{': 1, '[': 1, '(': 1, '}': -1, ']': -1, ')': -1 }[c] ?? 0;
    if (c === ',' && depth === 0 && !quoted) entries.push('');
    else entries[entries.length - 1] += c;
  }
  return entries;
}

/** 1 行の inputs = { a = x, b = y } を、キーごとの行に分ける */
const expandInlineInputs = (text) => text.replace(INLINE_INPUTS, (_, open, body) => [open, ...splitEntries(body), '}'].join('\n'));

/**
 * terragrunt.hcl の inputs のうち、別のユニットの outputs を指すものを、スタックの呼び出しの式にする
 *   vpc_id = dependency.vpc.outputs.vpc_id  →  vpc_id: { references: ['module.vpc.vpc_id'] }
 */
function inputsOf(unit, nameOfDir) {
  const text = expandInlineInputs(stripComments(readFileSync(join(unit, UNIT_FILE), 'utf8')));
  const deps = dependencies(text, unit);
  const outputRefs = (code) => [...code.matchAll(OUTPUT_REF)].filter(([, dep]) => nameOfDir.has(deps[dep])).map(([, dep, output]) => `module.${nameOfDir.get(deps[dep])}.${output}`);
  const entries = Object.entries(parseTopLevelMap(text, INPUTS_START, outputRefs));
  return Object.fromEntries(entries.filter(([, refs]) => refs.length).map(([key, refs]) => [key, reference(refs)]));
}

const planPathOf = (unit) => PLAN_FILES.map((file) => join(unit, file)).find(existsSync);

/** plan の無いユニットは、読めなかったものとして残す。親の設定だけを置く terragrunt.hcl はユニットではない */
function missingUnit(name) {
  return { name, plan: { configuration: { root_module: {} }, planned_values: { root_module: {} } }, sources: {}, unreadModules: [''] };
}

function readUnits(root) {
  const found = findUnits(resolve(root));
  const isParentOnly = (unit) => !planPathOf(unit) && found.some((other) => other.startsWith(`${unit}${sep}`));
  // plan のあるユニットを先にする。まとめた plan の版と主リージョンは最初のスタックのもの
  const units = found.filter((unit) => !isParentOnly(unit)).sort((a, b) => Boolean(planPathOf(b)) - Boolean(planPathOf(a)));
  if (!units.some(planPathOf)) throw new Error(`${root}: plan なし（terragrunt run --all --out-dir . --json-out-dir . -- plan が必要）`);
  const nameOfDir = unitNames(resolve(root), units);
  return units.map((unit) => {
    const name = nameOfDir.get(unit);
    const path = planPathOf(unit);
    if (!path) return missingUnit(name);
    const { plan, ...stack } = terraform.read({ doc: JSON.parse(readFileSync(path, 'utf8')), dir: workingDir(unit) });
    return { name, plan: { ...plan, generated_from: `terragrunt + ${plan.generated_from ?? 'terraform show -json'}` }, inputs: inputsOf(unit, nameOfDir), ...stack };
  });
}

export const terragrunt = Object.freeze({
  id: 'terragrunt',
  detect: ({ path, isDirectory }) => isDirectory && findUnits(path).length > 0,
  read: ({ path }) => ({ stacks: readUnits(path) }),
});
