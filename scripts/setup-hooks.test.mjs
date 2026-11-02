import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('setup-hooks.mjs', import.meta.url));
// pre-commit の中では GIT_DIR などが設定されていて、そのままだと実際のリポジトリを書き換える
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (cwd, ...args) => spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
const setup = (cwd) => spawnSync(process.execPath, [SCRIPT], { cwd, env: ENV });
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
