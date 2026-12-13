import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const workflow = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const jobs = Object.entries(workflow.jobs);
const DEFAULT_BRANCH = '${{ github.event.repository.default_branch }}';
const writes = (job) => Object.values(job.permissions ?? {}).includes('write');
const checkouts = (job) => job.steps.filter((step) => step.uses?.startsWith('actions/checkout@'));
const installs = (job) => job.steps.filter((step) => /\b(?:npm|npx|yarn|pnpm)\b/.test(step.run ?? '') || step.uses?.startsWith('actions/setup-node@'));

test('CI: 書き込みの権限を持つジョブは、既定のブランチのコードだけを動かし、依存パッケージを入れない', () => {
  const writers = jobs.filter(([, job]) => writes(job));
  assert.ok(writers.length > 0);
  for (const [name, job] of writers) {
    assert.deepEqual(checkouts(job).map((step) => step.with?.ref), checkouts(job).map(() => DEFAULT_BRANCH), name);
    assert.deepEqual(installs(job), [], name);
  }
});

test('CI: どのジョブも権限を明示し、checkout は認証情報を残さない', () => {
  for (const [name, job] of jobs) {
    assert.ok(job.permissions, `${name} に permissions が無い`);
    for (const step of job.steps.filter((s) => s.uses?.startsWith('actions/checkout@'))) assert.equal(step.with?.['persist-credentials'], false, name);
  }
});
