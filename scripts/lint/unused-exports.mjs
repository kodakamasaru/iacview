#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'acorn';

const ROOT = process.cwd();
const EXPORTERS = ['model', 'clouds', 'iac', 'viewer/src'];
const IMPORTERS = [...EXPORTERS, 'scripts', 'test', 'viewer/vite.config.js'];
const SKIPPED = new Set(['node_modules', 'fixtures']);
const SOURCE = /\.m?js$/;

function* walk(path) {
  if (!statSync(join(ROOT, path), { throwIfNoEntry: false })) return;
  if (!statSync(join(ROOT, path)).isDirectory()) {
    if (SOURCE.test(path)) yield path;
    return;
  }
  for (const entry of readdirSync(join(ROOT, path))) if (!SKIPPED.has(entry)) yield* walk(`${path}/${entry}`);
}

const programOf = (path) => parse(readFileSync(join(ROOT, path), 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });

function exportedNames(program) {
  return program.body.flatMap((node) => {
    if (node.type === 'ExportDefaultDeclaration') return ['default'];
    if (node.type !== 'ExportNamedDeclaration') return [];
    if (node.declaration?.declarations) return node.declaration.declarations.map((d) => d.id.name);
    if (node.declaration?.id) return [node.declaration.id.name];
    return node.specifiers.map((s) => s.exported.name);
  });
}

const wildcardExports = (path, program) => program.body.filter((node) => node.type === 'ExportAllDeclaration').map(() => `${path}: export * は名前を追えないので、読む名前を並べる`);

function importsOf(path, program) {
  return program.body.flatMap((node) => {
    if (!['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) || !node.source?.value.startsWith('.')) return [];
    const target = relative(ROOT, resolve(dirname(join(ROOT, path)), node.source.value));
    if (node.type === 'ExportAllDeclaration' || node.specifiers.some((s) => s.type === 'ImportNamespaceSpecifier')) return [[target, '*']];
    return node.specifiers.map((s) => [target, s.type === 'ImportDefaultSpecifier' ? 'default' : (s.imported ?? s.local).name]);
  });
}

const isTest = (path) => /\.test\.|(?:^|\/)test\//.test(path);
const isTooling = (path) => /^(?:clouds|iac)\/[^/]+\/scripts\//.test(path);
const used = new Set(IMPORTERS.flatMap((dir) => [...walk(dir)]).filter((path) => !isTest(path)).flatMap((path) => importsOf(path, programOf(path))).map(([target, name]) => `${target}#${name}`));
const exporters = EXPORTERS.flatMap((dir) => [...walk(dir)]).filter((path) => !isTest(path) && !isTooling(path));
const unused = [
  ...exporters.flatMap((path) => wildcardExports(path, programOf(path))),
  ...exporters.filter((path) => !used.has(`${path}#*`)).flatMap((path) => exportedNames(programOf(path)).filter((name) => !used.has(`${path}#${name}`)).map((name) => `${path}: ${name} を本体で読むファイルがない。テストだけが読むなら test/ に移し、使わないなら消す`)),
];
for (const line of unused) console.error(line);
if (unused.length) {
  console.error(`${unused.length} 件`);
  process.exit(1);
}
