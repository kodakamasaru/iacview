#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'acorn';

const ROOT = process.cwd();
const ENTRANCES = new Set([
  'model/cli.mjs',
  'model/schema.mjs',
  'model/extract/facts.mjs',
  'model/extract/iac/load.mjs',
  'model/extract/iac/intermediate.mjs',
  'model/evaluate/evaluate.mjs',
  'model/derive/model.mjs',
  'model/derive/diff.mjs',
  'model/derive/html.mjs',
]);
const TEST_FILE = /\.test\.m?js$/;
const isChecked = (path) => TEST_FILE.test(path) || (path.startsWith('test/') && /\.m?js$/.test(path));
const TEST_HOMES = ['test/', 'scripts/'];
const SKIPPED = new Set(['node_modules', 'dist', '.git', '.claude', 'fixtures', 'samples', 'infra']);

function* walk(dir) {
  for (const entry of readdirSync(join(ROOT, dir))) {
    if (SKIPPED.has(entry)) continue;
    const path = dir ? `${dir}/${entry}` : entry;
    if (statSync(join(ROOT, path)).isDirectory()) yield* walk(path);
    else if (isChecked(path)) yield path;
  }
}

function importedPaths(text) {
  const found = [];
  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source) found.push(node.source.value);
    if (node.type === 'ImportExpression') found.push(node.source.type === 'Literal' ? node.source.value : null);
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require') found.push(node.arguments[0]?.type === 'Literal' ? node.arguments[0].value : null);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(parse(text, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true }));
  return found;
}

const usesTooling = (path) => path.startsWith('scripts/') || !TEST_FILE.test(path);
const allowedFor = (path) => (target) => ENTRANCES.has(target) || target.startsWith('test/') || (usesTooling(path) && target.startsWith('scripts/'));

function violations(path, text) {
  if (!TEST_HOMES.some((home) => path.startsWith(home))) return [`${path}: テストは test/ に置く。実装の隣に置かない`];
  const allowed = allowedFor(path);
  return importedPaths(text).flatMap((spec) => {
    if (spec === null) return [`${path}: import の先は文字列で書く`];
    if (!spec.startsWith('.')) return [];
    const target = relative(ROOT, resolve(dirname(join(ROOT, path)), spec));
    return allowed(target) ? [] : [`${path}: ${target} はテストの入口ではない。入口（${[...ENTRANCES].join('、')}）から入力を渡し、出力を確かめる`];
  });
}

const given = process.argv.slice(2);
const files = given.length ? given.map((path) => relative(ROOT, resolve(path))) : [...walk('')];
const found = files.flatMap((path) => violations(path, readFileSync(join(ROOT, path), 'utf8')));
for (const line of found) console.error(line);
if (found.length) {
  console.error(`${found.length} 件`);
  process.exit(1);
}
