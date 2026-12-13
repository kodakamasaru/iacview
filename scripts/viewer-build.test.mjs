import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, utimesSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { ensureViewerBuilt } from './viewer-build.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const VIEWER = `${ROOT}dist/index.html`;
const ICONS = `${ROOT}dist/icons.json`;
const BUILD = `import(${JSON.stringify(new URL('./viewer-build.mjs', import.meta.url).href)}).then((m) => m.ensureViewerBuilt())`;

const builder = () =>
  new Promise((done) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', BUILD], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('close', (status) => done({ status, stderr }));
  });

function readBuilt() {
  try {
    const page = readFileSync(VIEWER, 'utf8');
    JSON.parse(readFileSync(ICONS, 'utf8'));
    return page.endsWith('-->\n') ? null : `途中までの index.html（${page.length} 文字）`;
  } catch (err) {
    return err.code ?? err.message;
  }
}

test('並列のテストが同時にビルドしても、読む側は書きかけや消えた dist を見ない', async () => {
  ensureViewerBuilt();
  utimesSync(VIEWER, 0, 0);
  const seen = [];
  let building = true;
  const builds = Promise.all([builder(), builder(), builder()]).finally(() => {
    building = false;
  });
  while (building) {
    const problem = readBuilt();
    if (problem) seen.push(problem);
    await sleep(5);
  }
  for (const { status, stderr } of await builds) assert.equal(status, 0, stderr);
  assert.deepEqual(seen, []);
  assert.equal(readBuilt(), null);
});
