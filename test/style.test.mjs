import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../model/evaluate/evaluate.mjs';
import { factsOfPath } from './support/inputs/input.mjs';

const DIR = fileURLToPath(new URL('./fixtures/style/', import.meta.url));

function factsOf(variant) {
  const stack = `${DIR}${variant}`;
  if (!existsSync(`${stack}/modules.json`)) return factsOfPath(`${stack}/plan.json`, stack);
  const dir = mkdtempSync(join(tmpdir(), 'iacview-style-'));
  try {
    cpSync(stack, dir, { recursive: true });
    mkdirSync(`${dir}/.terraform/modules`, { recursive: true });
    cpSync(`${stack}/modules.json`, `${dir}/.terraform/modules/modules.json`);
    return factsOfPath(`${dir}/plan.json`, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function resultOf(variant) {
  const facts = factsOf(variant);
  const nameOf = (id) => facts.resources.find((r) => r.id === id).displayName;
  return {
    findings: evaluate(facts).map((x) => `${x.severity} ${x.rule} ${nameOf(x.target)} ${x.message}`).sort(),
    exposure: facts.resources.filter((r) => r.exposure).map((r) => `${r.displayName} ${r.exposure}`).sort(),
  };
}

const base = resultOf('base');

test('基準の構成で、公開と広い権限を指摘する', () => {
  assert.deepEqual(base.findings, [
    'warning broad-permission web 無制限の権限（s3:*）',
    'warning broad-permission worker 無制限の権限（*:*）',
    'warning internet-reachable main インターネットから到達（tcp/5432）',
    'warning internet-reachable style-data インターネットから到達（公開ポリシー）',
    'warning internet-reachable web インターネットから到達（tcp/22）',
  ]);
});

for (const variant of readdirSync(DIR).filter((name) => name !== 'base')) {
  test(`書き方 ${variant}: 基準と同じ指摘になる`, () => {
    assert.deepEqual(resultOf(variant), base);
  });
}
