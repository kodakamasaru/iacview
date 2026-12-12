#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROVIDER_VERSION = '6.75.0';
const SENSITIVE_TABLE = new URL('../model/extract/iac/cloudformation/sensitive-attributes.json', import.meta.url);
const EXCLUSIONS = new URL('../test/fixtures/coverage/aws-exclusions.json', import.meta.url);
const LISTED = new URL('../test/fixtures/coverage/aws.txt', import.meta.url);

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

function exclusionProblems(resources) {
  const { aliases, excluded } = JSON.parse(readFileSync(EXCLUSIONS, 'utf8'));
  const listed = readFileSync(LISTED, 'utf8').trim().split('\n');
  const sameSchema = (a, b) => JSON.stringify(resources[a]) === JSON.stringify(resources[b]);
  return [
    ...Object.entries(aliases).filter(([, target]) => !resources[target]).map(([type, target]) => `別名 ${type} の行き先 ${target} が無い`),
    ...Object.entries(aliases).filter(([type, target]) => resources[type] && !sameSchema(type, target)).map(([type, target]) => `別名 ${type} は ${target} と別の種類として実在する`),
    ...Object.keys(excluded).filter((type) => resources[type]).map((type) => `除外した ${type} が実在する`),
    ...listed.filter((type) => !resources[type] && !(type in aliases) && !(type in excluded)).map((type) => `一覧の ${type} が無い`),
  ];
}

const sensitiveTable = (resources) =>
  Object.entries(resources)
    .map(([type, resource]) => [type, [...new Set(sensitiveIn(resource.block))].sort()])
    .filter(([, attrs]) => attrs.length)
    .sort(([a], [b]) => a.localeCompare(b));

const tableText = (table) => `{\n${table.map(([type, attrs]) => `  ${JSON.stringify(type)}: ${JSON.stringify(attrs)}`).join(',\n')}\n}\n`;

const [schemaPath] = process.argv.slice(2);
const schema = schemaPath ? JSON.parse(readFileSync(schemaPath, 'utf8')) : providerSchema();
const resources = Object.values(schema.provider_schemas)[0].resource_schemas;
const problems = exclusionProblems(resources);
if (problems.length) {
  console.error(`aws-exclusions.json がプロバイダ ${PROVIDER_VERSION} と合わない:\n${problems.join('\n')}`);
  process.exit(1);
}
const table = sensitiveTable(resources);
writeFileSync(SENSITIVE_TABLE, tableText(table));
writeFileSync(EXCLUSIONS, readFileSync(EXCLUSIONS, 'utf8').replace(/"checkedWith": "[^"]*"/, `"checkedWith": "${PROVIDER_VERSION}"`));
console.log(`プロバイダ ${PROVIDER_VERSION}: 機密属性 ${table.length} 種類、除外の一覧は一致`);
