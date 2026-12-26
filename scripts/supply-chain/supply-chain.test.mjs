import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const settings = parse(read('pnpm-workspace.yaml'));
const pkg = JSON.parse(read('package.json'));
const workflow = parse(read('.github/workflows/ci.yml'));
const TWO_DAYS_IN_MINUTES = 2 * 24 * 60;

test('依存パッケージは、公開から 2 日たったものだけを入れる', () => {
  assert.ok(settings.minimumReleaseAge >= TWO_DAYS_IN_MINUTES, `minimumReleaseAge: ${settings.minimumReleaseAge}`);
  assert.equal(settings.minimumReleaseAgeExclude, undefined);
});

test('依存パッケージの信頼の格下げ、git や tarball からの間接依存、許していないビルドスクリプトを拒む', () => {
  assert.equal(settings.trustPolicy, 'no-downgrade');
  assert.equal(settings.blockExoticSubdeps, true);
  assert.equal(settings.strictDepBuilds, true);
  assert.equal(settings.dangerouslyAllowAllBuilds, undefined);
  assert.deepEqual(Object.entries(settings.allowBuilds ?? {}).filter(([, allowed]) => allowed !== false), []);
});

test('npm では入れられず、pnpm の版は package.json の 1 か所だけに書く', () => {
  assert.deepEqual(pkg.devEngines.packageManager, { name: 'pnpm', version: pkg.devEngines.packageManager.version, onFail: 'error' });
  assert.match(pkg.devEngines.packageManager.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.packageManager, undefined);
  const setups = Object.values(workflow.jobs).flatMap((job) => job.steps.filter((step) => step.uses?.startsWith('pnpm/setup@')));
  assert.ok(setups.length > 0);
  for (const step of setups) {
    assert.match(step.uses, /@[0-9a-f]{40}$/, 'action は commit の SHA で固定する');
    assert.equal(step.with?.version, undefined);
  }
});

test('npm への公開は、鍵を使わず、部品を入れて動かす job と分けて行う', () => {
  const { jobs, permissions } = parse(read('.github/workflows/publish.yml'));
  assert.deepEqual(permissions, {});
  assert.deepEqual(jobs.publish.permissions, { 'id-token': 'write' });
  assert.equal(jobs.pack.permissions['id-token'], undefined);
  const steps = Object.values(jobs).flatMap((job) => job.steps);
  for (const { uses } of steps.filter((step) => step.uses)) assert.match(uses, /@[0-9a-f]{40}$/);
  assert.doesNotMatch(read('.github/workflows/publish.yml'), /secrets\.|NODE_AUTH_TOKEN|_authToken/);
  assert.ok(jobs.publish.steps.every((step) => !/pnpm|npm (ci|install)|git /.test(step.run ?? '')));
});
