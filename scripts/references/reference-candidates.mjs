#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';

const [cloud, schemaPath] = process.argv.slice(2);
if (!cloud || !schemaPath) {
  console.error('使い方: node scripts/references/reference-candidates.mjs <クラウド> <terraform providers schema -json の出力>');
  process.exit(1);
}

const LISTED = new URL(`../../clouds/${cloud}/test/coverage/${cloud}.txt`, import.meta.url);
const OUT = new URL(`../../clouds/${cloud}/test/coverage/${cloud}-references.txt`, import.meta.url);
const REFERENCE_NAME = /(?:^|_)(?:ids?|arns?|names?)$/;
const OWN_NAMES = new Set(['id', 'name', 'names']);
const MAX_DEPTH = 2;

const settable = (attribute) => attribute.required || attribute.optional;
const stringy = (type) => type === 'string' || (Array.isArray(type) && ['list', 'set'].includes(type[0]) && type[1] === 'string');

function* candidatesIn(block, path, expressionPath, depth) {
  for (const [name, attribute] of Object.entries(block.attributes ?? {})) {
    if (OWN_NAMES.has(name) || !settable(attribute)) continue;
    if (attribute.nested_type) {
      if (depth < MAX_DEPTH) yield* candidatesIn(attribute.nested_type, [...path, name], expressionPath ?? [...path, name], depth + 1);
    } else if (stringy(attribute.type) && REFERENCE_NAME.test(name)) {
      yield { path: [...path, name].join('.'), expression: (expressionPath ?? [...path, name]).join('.') };
    }
  }
  for (const [name, nested] of Object.entries(block.block_types ?? {})) if (depth < MAX_DEPTH) yield* candidatesIn(nested.block, [...path, name], expressionPath, depth + 1);
}

const resources = Object.values(JSON.parse(readFileSync(schemaPath, 'utf8')).provider_schemas)[0].resource_schemas;
const listed = readFileSync(LISTED, 'utf8').trim().split('\n');
const lines = listed
  .filter((type) => resources[type])
  .flatMap((type) => [...new Map([...candidatesIn(resources[type].block, [], undefined, 0)].map((c) => [c.expression, c])).values()].map((c) => `${type} ${c.expression}`))
  .sort();
writeFileSync(OUT, `${[...new Set(lines)].join('\n')}\n`);
console.log(`${OUT.pathname}: ${lines.length} 件`);
