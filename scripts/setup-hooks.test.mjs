import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('setup-hooks.mjs', import.meta.url));
const redirectsGitToRepositoryUnderCommit = (name) => name.startsWith('GIT_');
const ENV_OUTSIDE_PRE_COMMIT = Object.fromEntries(Object.entries(process.env).filter(([name]) => !redirectsGitToRepositoryUnderCommit(name)));
const git = (cwd, ...args) => spawnSync('git', args, { cwd, env: ENV_OUTSIDE_PRE_COMMIT, encoding: 'utf8' });
const setup = (cwd) => spawnSync(process.execPath, [SCRIPT], { cwd, env: ENV_OUTSIDE_PRE_COMMIT });
const hooksPath = (cwd) => git(cwd, 'config', '--local', 'core.hooksPath').stdout.trim();

test('親のリポジトリの設定を変えず、.git が無くても失敗しない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-hooks-'));
  try {
    git(dir, 'init', '-q');
    const vendored = join(dir, 'vendor/infralens');
    mkdirSync(vendored, { recursive: true });
    writeFileSync(join(vendored, 'package.json'), '{}');
    assert.equal(setup(vendored).status, 0);
    assert.equal(hooksPath(dir), '');
    assert.equal(setup(dir).status, 0);
    assert.equal(hooksPath(dir), '.githooks');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
