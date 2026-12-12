import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = new URL('./aws-provider-tables.mjs', import.meta.url).pathname;
const OUTPUTS = ['../model/extract/iac/cloudformation/sensitive-attributes.json', '../test/fixtures/coverage/aws-exclusions.json'].map((path) => new URL(path, import.meta.url));

function runWith(resources) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-schema-'));
  const schema = join(dir, 'schema.json');
  writeFileSync(schema, JSON.stringify({ provider_schemas: { 'registry.terraform.io/hashicorp/aws': { resource_schemas: resources } } }));
  const before = OUTPUTS.map((url) => readFileSync(url, 'utf8'));
  const res = spawnSync(process.execPath, [SCRIPT, schema], { encoding: 'utf8' });
  const changed = OUTPUTS.filter((url, i) => readFileSync(url, 'utf8') !== before[i]);
  rmSync(dir, { recursive: true, force: true });
  return { ...res, changed };
}

const block = (attributes) => ({ block: { attributes } });

test('除外の一覧が合わないスキーマでは、表を書かずに、合わない種類を挙げて止まる', () => {
  const res = runWith({ aws_lb: block({ name: {} }), aws_alb: block({ other: {} }), aws_account: block({}) });
  assert.equal(res.status, 1);
  assert.deepEqual(res.changed, []);
  assert.match(res.stderr, /別名 aws_acm の行き先 aws_acm_certificate が無い/);
  assert.match(res.stderr, /別名 aws_alb は aws_lb と別の種類として実在する/);
  assert.match(res.stderr, /除外した aws_account が実在する/);
  assert.match(res.stderr, /一覧の aws_instance が無い/);
});
