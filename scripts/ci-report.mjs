#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PER_FILE_HEADING } from './report.mjs';

export const MARKER = '<!-- infralens-test-report -->';
const COMMENT_LIMIT = 65536;
const ROOM_FOR_LINKS = 2000;
const ARTIFACT_NAME = 'e2e-report';

export function commentBody(report, { sha, artifactUrl, runUrl }) {
  const head = report.split(PER_FILE_HEADING)[0].trim();
  const room = COMMENT_LIMIT - ROOM_FOR_LINKS;
  const summary = head.length > room ? `${head.slice(0, room)}\n\n…（続きはジョブのサマリー）` : head;
  const links = [
    artifactUrl && `- 見た目の変化と全テストのレポート: [${ARTIFACT_NAME}](${artifactUrl})（zip の中の index.html を開く。変化と失敗だけに絞って見られる）`,
    `- テストごとの一覧: [ジョブのサマリー](${runUrl})`,
  ].filter(Boolean);
  return [MARKER, summary, links.join('\n'), `コミット ${sha.slice(0, 7)} の結果。push のたびにこのコメントを書き換える。`].join('\n\n');
}

export function staleArtifacts(artifacts, { currentRunId, openBranches }) {
  return artifacts.filter((a) => a.name === ARTIFACT_NAME && String(a.workflow_run?.id) !== String(currentRunId) && !openBranches.includes(a.workflow_run?.head_branch));
}

export function baselineArtifact(artifacts, { branch, baseSha, currentRunId }) {
  const candidates = artifacts
    .filter((a) => a.name === ARTIFACT_NAME && !a.expired && a.workflow_run?.head_branch === branch && String(a.workflow_run.id) !== String(currentRunId))
    .toSorted((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return candidates.find((a) => a.workflow_run.head_sha === baseSha) ?? candidates[0] ?? null;
}

function github() {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL = 'https://api.github.com' } = process.env;
  const call = async (method, path, body) => {
    const res = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
      method,
      headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };
  const all = async (path, pick = (page) => page) => {
    const found = [];
    for (let page = 1; ; page += 1) {
      const items = pick(await call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
      found.push(...items);
      if (items.length < 100) return found;
    }
  };
  return { call, all };
}

async function upsertComment({ pr, report, sha, artifactUrl, runUrl }) {
  const { call, all } = github();
  const body = commentBody(readFileSync(report, 'utf8'), { sha, artifactUrl, runUrl });
  const mine = (await all(`issues/${pr}/comments`)).find((c) => c.body?.startsWith(MARKER));
  if (mine) await call('PATCH', `issues/comments/${mine.id}`, { body });
  else await call('POST', `issues/${pr}/comments`, { body });
  console.log(mine ? `コメント ${mine.id} を書き換えた` : 'コメントを足した');
}

async function pruneArtifacts({ currentRunId }) {
  const { call, all } = github();
  const openBranches = (await all('pulls?state=open')).map((p) => p.head.ref);
  const stale = staleArtifacts(await all(`actions/artifacts?name=${ARTIFACT_NAME}`, (page) => page.artifacts), { currentRunId, openBranches });
  for (const artifact of stale) await call('DELETE', `actions/artifacts/${artifact.id}`);
  console.log(`開いている PR の無い古い ${ARTIFACT_NAME} を ${stale.length} 件消した`);
}

async function findBaseline({ branch, baseSha, currentRunId }) {
  const { all } = github();
  const found = baselineArtifact(await all(`actions/artifacts?name=${ARTIFACT_NAME}`, (page) => page.artifacts), { branch, baseSha, currentRunId });
  if (!found) {
    console.log(`${branch} の ${ARTIFACT_NAME} が無い。変化は出さない`);
    return;
  }
  const outputs = `run-id=${found.workflow_run.id}\nsha=${found.workflow_run.head_sha}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs);
  console.log(`${branch} の ${found.workflow_run.head_sha.slice(0, 7)}（実行 ${found.workflow_run.id}）のレポートと比べる`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { pr: { type: 'string' }, report: { type: 'string' }, sha: { type: 'string' }, 'artifact-url': { type: 'string' }, 'run-url': { type: 'string' }, 'run-id': { type: 'string' }, branch: { type: 'string' }, 'base-sha': { type: 'string' } },
  });
  const commands = {
    comment: () => upsertComment({ pr: values.pr, report: values.report, sha: values.sha, artifactUrl: values['artifact-url'], runUrl: values['run-url'] }),
    prune: () => pruneArtifacts({ currentRunId: values['run-id'] }),
    baseline: () => findBaseline({ branch: values.branch ?? 'main', baseSha: values['base-sha'], currentRunId: values['run-id'] }),
  };
  const command = commands[positionals[0]];
  if (!command) throw new Error(`使い方: ci-report.mjs comment|prune|baseline（渡されたもの: ${positionals[0]}）`);
  await command();
}
