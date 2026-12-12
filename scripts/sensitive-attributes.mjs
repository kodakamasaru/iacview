#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROVIDER_VERSION = '6.75.0';
const OUT = new URL('../model/extract/iac/cloudformation/sensitive-attributes.json', import.meta.url);

function run(args, cwd) {
  const res = spawnSync('terraform', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, CHECKPOINT_DISABLE: '1' } });
  if (res.error) throw new Error(`terraform が実行できません: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`terraform ${args[0]}: ${res.stderr}`);
  return res.stdout;
}

function providerSchema() {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-schema-'));
  try {
    writeFileSync(join(dir, 'main.tf'), `terraform {\n  required_providers {\n    aws = {\n      source  = "hashicorp/aws"\n      version = "${PROVIDER_VERSION}"\n    }\n  }\n}\n`);
    run(['init', '-input=false', '-no-color'], dir);
    return JSON.parse(run(['providers', 'schema', '-json'], dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sensitiveIn = (block) => [...Object.entries(block.attributes ?? {}).filter(([, a]) => a.sensitive).map(([name]) => name), ...Object.values(block.block_types ?? {}).flatMap((nested) => sensitiveIn(nested.block))];

const [schemaPath] = process.argv.slice(2);
const schema = schemaPath ? JSON.parse(readFileSync(schemaPath, 'utf8')) : providerSchema();
const provider = Object.values(schema.provider_schemas)[0];
const table = Object.fromEntries(
  Object.entries(provider.resource_schemas)
    .map(([type, resource]) => [type, [...new Set(sensitiveIn(resource.block))].sort()])
    .filter(([, attrs]) => attrs.length)
    .sort(([a], [b]) => a.localeCompare(b)),
);
const lines = Object.entries(table).map(([type, attrs]) => `  ${JSON.stringify(type)}: ${JSON.stringify(attrs)}`);
writeFileSync(OUT, `{\n${lines.join(',\n')}\n}\n`);
console.log(`${Object.keys(table).length} 種類`);
