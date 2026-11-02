// 書き方を変えても結果が同じこと。model/fixtures/style/ は、同じ AWS 構成を書き方だけ変えた実際の terraform plan。
// 比べるのは実体の名前で、アドレスは書き方で変わるので使わない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from './extract/facts.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { scanStack } from './extract/terraform/source.mjs';

const DIR = fileURLToPath(new URL('./fixtures/style/', import.meta.url));

/** terraform init が書く modules.json は .terraform の中で git の管理外なので、一時ディレクトリに置き直して読む */
function scanned(variant) {
  const stack = `${DIR}${variant}`;
  if (!existsSync(`${stack}/modules.json`)) return scanStack(stack);
  const dir = mkdtempSync(join(tmpdir(), 'infralens-style-'));
  try {
    cpSync(stack, dir, { recursive: true });
    mkdirSync(`${dir}/.terraform/modules`, { recursive: true });
    cpSync(`${stack}/modules.json`, `${dir}/.terraform/modules/modules.json`);
    return scanStack(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function resultOf(variant) {
  const { sources, ...rest } = scanned(variant);
  const facts = extractFacts(JSON.parse(readFileSync(`${DIR}${variant}/plan.json`, 'utf8')), sources, rest);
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
