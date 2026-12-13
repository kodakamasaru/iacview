#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROVIDER_VERSION = '5.30.0';
const SENSITIVE_TABLE = new URL('../model/extract/cloudflare/sensitive-attributes.json', import.meta.url);
const LISTED = new URL('../test/fixtures/coverage/cloudflare.txt', import.meta.url);

function run(args, cwd) {
  const res = spawnSync('terraform', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, CHECKPOINT_DISABLE: '1' } });
  if (res.error) throw new Error(`terraform が実行できません: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`terraform ${args[0]}: ${res.stderr}`);
  return res.stdout;
}

function providerSchema() {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-schema-'));
  try {
    writeFileSync(join(dir, 'main.tf'), `terraform {\n  required_providers {\n    cloudflare = {\n      source  = "cloudflare/cloudflare"\n      version = "${PROVIDER_VERSION}"\n    }\n  }\n}\n`);
    run(['init', '-input=false', '-no-color'], dir);
    return JSON.parse(run(['providers', 'schema', '-json'], dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sensitivePaths = (attributes = {}, blockTypes = {}, prefix = '') => [
  ...Object.entries(attributes).flatMap(([name, a]) => [...(a.sensitive ? [`${prefix}${name}`] : []), ...(a.nested_type ? sensitivePaths(a.nested_type.attributes, {}, `${prefix}${name}.`) : [])]),
  ...Object.entries(blockTypes).flatMap(([name, nested]) => sensitivePaths(nested.block.attributes, nested.block.block_types, `${prefix}${name}.`)),
];

const sensitiveTable = (resources) =>
  Object.entries(resources)
    .map(([type, resource]) => [type, [...new Set(sensitivePaths(resource.block.attributes, resource.block.block_types))].sort()])
    .filter(([, paths]) => paths.length)
    .sort(([a], [b]) => a.localeCompare(b));

const tableText = (table) => `{\n${table.map(([type, paths]) => `  ${JSON.stringify(type)}: ${JSON.stringify(paths)}`).join(',\n')}\n}\n`;

const [schemaPath] = process.argv.slice(2);
const schema = schemaPath ? JSON.parse(readFileSync(schemaPath, 'utf8')) : providerSchema();
const resources = Object.values(schema.provider_schemas)[0].resource_schemas;
writeFileSync(SENSITIVE_TABLE, tableText(sensitiveTable(resources)));
writeFileSync(LISTED, `${Object.keys(resources).toSorted().join('\n')}\n`);
console.log(`cloudflare ${PROVIDER_VERSION}: ${Object.keys(resources).length} 種類`);
