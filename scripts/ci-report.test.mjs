import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARKER, baselineArtifact, commentBody, staleArtifacts } from './ci-report.mjs';

const REPORT = '## テスト結果\n\n✅ 成功 2 件　❌ 失敗 1 件　⏭ skip 0 件\n\n### 失敗したテスト\n\n- ❌ `a.test.mjs` 落ちる\n\n### 確かめていること（ファイルごと）\n\n<details><summary>a.test.mjs</summary>\n\n- ✅ 通る\n\n</details>\n';
const LINKS = { sha: '0123456789abcdef', artifactUrl: 'https://example.com/artifact', runUrl: 'https://example.com/run' };

test('PR のコメントは目印で始まり、件数と失敗と図へのリンクを載せ、テストごとの一覧はサマリーに任せる', () => {
  const body = commentBody(REPORT, LINKS);
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /成功 2 件　❌ 失敗 1 件/);
  assert.match(body, /- ❌ `a\.test\.mjs` 落ちる/);
  assert.match(body, /\[e2e-report\]\(https:\/\/example\.com\/artifact\)/);
  assert.match(body, /\[ジョブのサマリー\]\(https:\/\/example\.com\/run\)/);
  assert.match(body, /コミット 0123456 の結果/);
  assert.doesNotMatch(body, /通る|確かめていること/);
});

test('図が上がらなかったときは、図へのリンクを載せない', () => {
  assert.doesNotMatch(commentBody(REPORT, { ...LINKS, artifactUrl: '' }), /e2e-report/);
});

test('失敗が多くても、コメントは GitHub の上限 65536 文字に収める', () => {
  const failures = Array.from({ length: 5000 }, (_, i) => `- ❌ \`a.test.mjs\` 落ちる ${i} ${'x'.repeat(40)}`).join('\n');
  const body = commentBody(`## テスト結果\n\n### 失敗したテスト\n\n${failures}\n`, LINKS);
  assert.ok(body.length <= 65536, `${body.length}`);
  assert.match(body, /続きはジョブのサマリー/);
  assert.match(body, /ジョブのサマリー\]\(https:\/\/example\.com\/run\)/);
});

test('消すのは、今の実行のものでも開いている PR のものでもない e2e-report だけ', () => {
  const artifact = (id, name, runId, branch) => ({ id, name, workflow_run: { id: runId, head_branch: branch } });
  const artifacts = [artifact(1, 'e2e-report', 10, 'main'), artifact(2, 'e2e-report', 11, 'feature'), artifact(3, 'e2e-report', 12, 'merged'), artifact(4, 'other', 13, 'main'), artifact(5, 'e2e-report', 14, 'main')];
  assert.deepEqual(staleArtifacts(artifacts, { currentRunId: '14', openBranches: ['feature'] }).map((a) => a.id), [1, 3]);
});

function fakeGithub(state) {
  const calls = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const page = Number(url.searchParams.get('page') ?? 1);
      calls.push({ method: req.method, path: url.pathname, body: raw && JSON.parse(raw) });
      const json = (status, value) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(value === undefined ? '' : JSON.stringify(value));
      };
      const paged = (items) => items.slice((page - 1) * 100, page * 100);
      if (req.method === 'GET' && url.pathname === '/repos/o/r/issues/7/comments') return json(200, paged(state.comments));
      if (req.method === 'POST' && url.pathname === '/repos/o/r/issues/7/comments') {
        state.comments.push({ id: 900 + state.comments.length, body: JSON.parse(raw).body });
        return json(201, {});
      }
      if (req.method === 'PATCH' && url.pathname.startsWith('/repos/o/r/issues/comments/')) {
        state.comments.find((c) => c.id === Number(url.pathname.split('/').at(-1))).body = JSON.parse(raw).body;
        return json(200, {});
      }
      if (req.method === 'GET' && url.pathname === '/repos/o/r/pulls') return json(200, paged(state.pulls));
      if (req.method === 'GET' && url.pathname === '/repos/o/r/actions/artifacts') return json(200, { artifacts: paged(state.artifacts) });
      if (req.method === 'DELETE' && url.pathname.startsWith('/repos/o/r/actions/artifacts/')) {
        state.artifacts = state.artifacts.filter((a) => a.id !== Number(url.pathname.split('/').at(-1)));
        res.writeHead(204);
        return res.end();
      }
      return json(404, { message: 'not found' });
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ calls, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

const CLI = new URL('./ci-report.mjs', import.meta.url).pathname;
const runAsync = (api, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: api } });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
  });

test('CLI: 1 回目は PR にコメントを足し、push しなおしたら同じコメントを書き換える。人のコメントには触らない', async () => {
  const state = { comments: [...Array.from({ length: 120 }, (_, i) => ({ id: i + 1, body: `人のコメント ${i}` }))] };
  const api = await fakeGithub(state);
  const dir = mkdtempSync(join(tmpdir(), 'infralens-ci-report-'));
  const report = join(dir, 'report.md');
  try {
    writeFileSync(report, REPORT);
    await runAsync(api.url, ['comment', '--pr', '7', '--report', report, '--sha', 'aaaaaaa111', '--artifact-url', 'https://example.com/a', '--run-url', 'https://example.com/r']);
    writeFileSync(report, REPORT.replace('失敗 1 件', '失敗 0 件'));
    await runAsync(api.url, ['comment', '--pr', '7', '--report', report, '--sha', 'bbbbbbb222', '--artifact-url', 'https://example.com/b', '--run-url', 'https://example.com/r']);
  } finally {
    api.close();
    rmSync(dir, { recursive: true, force: true });
  }
  const ours = state.comments.filter((c) => c.body.startsWith(MARKER));
  assert.equal(ours.length, 1);
  assert.match(ours[0].body, /失敗 0 件/);
  assert.match(ours[0].body, /コミット bbbbbbb/);
  assert.equal(state.comments.filter((c) => c.body.startsWith('人のコメント')).length, 120);
});

test('CLI: prune は、開いている PR の無い古い e2e-report を消し、今の実行と開いている PR のものは残す', async () => {
  const artifact = (id, runId, branch) => ({ id, name: 'e2e-report', workflow_run: { id: runId, head_branch: branch } });
  const state = { pulls: [{ head: { ref: 'feature' } }], artifacts: [artifact(1, 10, 'main'), artifact(2, 11, 'feature'), artifact(3, 12, 'merged'), artifact(4, 14, 'main')] };
  const api = await fakeGithub(state);
  try {
    await runAsync(api.url, ['prune', '--run-id', '14']);
  } finally {
    api.close();
  }
  assert.deepEqual(state.artifacts.map((a) => a.id), [2, 4]);
});

test('比べる相手は、今の実行でない main の e2e-report のうち、PR の土台のコミットのもの。無ければいちばん新しいもの', () => {
  const artifact = (id, runId, branch, sha, createdAt, expired = false) => ({ id, name: 'e2e-report', expired, created_at: createdAt, workflow_run: { id: runId, head_branch: branch, head_sha: sha } });
  const artifacts = [artifact(1, 10, 'main', 'aaa', '2026-01-01'), artifact(2, 11, 'main', 'bbb', '2026-01-03'), artifact(3, 12, 'feature', 'ccc', '2026-01-04'), artifact(4, 13, 'main', 'ddd', '2026-01-05', true), artifact(5, 14, 'main', 'eee', '2026-01-06')];
  assert.equal(baselineArtifact(artifacts, { branch: 'main', baseSha: 'aaa', currentRunId: '14' }).id, 1);
  assert.equal(baselineArtifact(artifacts, { branch: 'main', baseSha: 'zzz', currentRunId: '14' }).id, 2);
  assert.equal(baselineArtifact(artifacts, { branch: 'main', baseSha: 'zzz', currentRunId: '99' }).id, 5);
  assert.equal(baselineArtifact([], { branch: 'main', baseSha: 'aaa', currentRunId: '1' }), null);
});

test('CLI: baseline は比べる実行の番号とコミットを GITHUB_OUTPUT に書く', async () => {
  const state = { artifacts: [{ id: 1, name: 'e2e-report', created_at: '2026-01-01', workflow_run: { id: 10, head_branch: 'main', head_sha: 'abc1234def' } }] };
  const api = await fakeGithub(state);
  const dir = mkdtempSync(join(tmpdir(), 'infralens-ci-report-'));
  const output = join(dir, 'output');
  writeFileSync(output, '');
  try {
    process.env.GITHUB_OUTPUT = output;
    await runAsync(api.url, ['baseline', '--base-sha', 'abc1234def', '--run-id', '20']);
    assert.equal(readFileSync(output, 'utf8'), 'run-id=10\nsha=abc1234def\n');
  } finally {
    delete process.env.GITHUB_OUTPUT;
    api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
