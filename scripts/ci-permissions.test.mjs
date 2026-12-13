import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const workflow = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const jobs = Object.entries(workflow.jobs);
const runsProjectCode = (job) => job.steps.some((step) => /\bnpm\b|\bnpx\b/.test(step.run ?? ''));
const writes = (job) => Object.entries(job.permissions ?? {}).filter(([, level]) => level === 'write').map(([scope]) => scope);

test('CI: 依存パッケージやテストを動かすジョブは、書き込みの権限を持たない', () => {
  assert.ok(jobs.some(([, job]) => runsProjectCode(job)));
  for (const [name, job] of jobs) if (runsProjectCode(job)) assert.deepEqual(writes(job), [], name);
});

test('CI: どのジョブも権限を明示し、checkout は認証情報を残さない', () => {
  for (const [name, job] of jobs) {
    assert.ok(job.permissions, `${name} に permissions が無い`);
    for (const step of job.steps.filter((s) => s.uses?.startsWith('actions/checkout@'))) assert.equal(step.with?.['persist-credentials'], false, name);
  }
});
