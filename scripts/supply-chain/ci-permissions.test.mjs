import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const workflow = parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const jobs = Object.entries(workflow.jobs);
const writes = (job) => Object.values(job.permissions ?? {}).includes('write');
const installs = (job) => job.steps.filter((step) => /\b(?:npm|npx|yarn|pnpm)\b/.test(step.run ?? '') || step.uses?.startsWith('actions/setup-node@') || step.uses?.startsWith('pnpm/setup@'));
const SAME_REPOSITORY = 'github.event.pull_request.head.repo.full_name == github.repository';

test('CI: 書き込みの権限を持つジョブは、依存パッケージを入れず、PR ではリポジトリの中のブランチからだけ動く', () => {
  const writers = jobs.filter(([, job]) => writes(job));
  assert.ok(writers.length > 0);
  for (const [name, job] of writers) {
    assert.deepEqual(installs(job), [], name);
    const onPullRequest = !String(job.if ?? '').includes("github.event_name == 'push'");
    if (onPullRequest) assert.ok(String(job.if ?? '').includes(SAME_REPOSITORY), `${name} はフォークの PR でも動く`);
  }
});

test('CI: どのジョブも権限を明示し、checkout は認証情報を残さない', () => {
  for (const [name, job] of jobs) {
    assert.ok(job.permissions, `${name} に permissions が無い`);
    for (const step of job.steps.filter((s) => s.uses?.startsWith('actions/checkout@'))) assert.equal(step.with?.['persist-credentials'], false, name);
  }
});
