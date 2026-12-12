#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'acorn';

const ROOT = process.cwd();
const EXPORTERS = ['model', 'viewer/src'];
const IMPORTERS = ['model', 'viewer/src', 'scripts', 'test', 'vite.config.js'];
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
    if (node.type !== 'ExportNamedDeclaration' || node.source) return [];
    if (node.declaration?.declarations) return node.declaration.declarations.map((d) => d.id.name);
    if (node.declaration?.id) return [node.declaration.id.name];
    return node.specifiers.map((s) => s.exported.name);
  });
}

function importsOf(path, program) {
  return program.body.flatMap((node) => {
    if (!['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) || !node.source?.value.startsWith('.')) return [];
    const target = relative(ROOT, resolve(dirname(join(ROOT, path)), node.source.value));
    if (node.type === 'ExportAllDeclaration' || node.specifiers.some((s) => s.type === 'ImportNamespaceSpecifier')) return [[target, '*']];
    return node.specifiers.map((s) => [target, s.type === 'ImportDefaultSpecifier' ? 'default' : (s.imported ?? s.local).name]);
  });
}

const used = new Set(IMPORTERS.flatMap((dir) => [...walk(dir)]).flatMap((path) => importsOf(path, programOf(path))).map(([target, name]) => `${target}#${name}`));
const unused = EXPORTERS.flatMap((dir) => [...walk(dir)])
  .filter((path) => !/\.test\./.test(path) && !used.has(`${path}#*`))
  .flatMap((path) => exportedNames(programOf(path)).filter((name) => !used.has(`${path}#${name}`)).map((name) => `${path}: ${name} を読むファイルがない。export を外すか、使わないなら消す`));
for (const line of unused) console.error(line);
if (unused.length) {
  console.error(`${unused.length} 件`);
  process.exit(1);
}
