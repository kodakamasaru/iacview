import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { blockEnd, parseTopLevelMap, stripComments } from '../terraform/source.mjs';
import { reference } from '../intermediate.mjs';
import { terraform } from '../terraform/terraform.mjs';

const UNIT_FILE = 'terragrunt.hcl';
const PLAN_FILES = Object.freeze(['tfplan.json', 'plan.json']);
const SKIPPED_DIRS = new Set(['.terragrunt-cache', '.terraform', '.git', 'node_modules']);
const GENERATED_STACK_DIR = '.terragrunt-stack';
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

function unitNames(root, units) {
  const names = units.map((unit) => unitName(root, unit));
  const hashOf = (unit) => createHash('sha256').update(relative(root, unit)).digest('hex').slice(0, 8);
  return new Map(units.map((unit, i) => [unit, names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${names[i]}-${hashOf(unit)}`]));
}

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

const expandInlineInputs = (text) => text.replace(INLINE_INPUTS, (_, open, body) => [open, ...splitEntries(body), '}'].join('\n'));

function inputsOf(unit, nameOfDir) {
  const text = expandInlineInputs(stripComments(readFileSync(join(unit, UNIT_FILE), 'utf8')));
  const deps = dependencies(text, unit);
  const outputRefs = (code) => [...code.matchAll(OUTPUT_REF)].filter(([, dep]) => nameOfDir.has(deps[dep])).map(([, dep, output]) => `module.${nameOfDir.get(deps[dep])}.${output}`);
  const entries = Object.entries(parseTopLevelMap(text, INPUTS_START, outputRefs));
  return Object.fromEntries(entries.filter(([, refs]) => refs.length).map(([key, refs]) => [key, reference(refs)]));
}

const planPathOf = (unit) => PLAN_FILES.map((file) => join(unit, file)).find(existsSync);

const plannedFirstAsPrimary = (units) => units.toSorted((a, b) => Boolean(planPathOf(b)) - Boolean(planPathOf(a)));

function missingUnit(name) {
  return { name, plan: { configuration: { root_module: {} }, planned_values: { root_module: {} } }, sources: {}, unreadModules: [''] };
}

function readUnits(root) {
  const found = findUnits(resolve(root));
  const isParentOnly = (unit) => !planPathOf(unit) && found.some((other) => other.startsWith(`${unit}${sep}`));
  const units = plannedFirstAsPrimary(found.filter((unit) => !isParentOnly(unit)));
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
