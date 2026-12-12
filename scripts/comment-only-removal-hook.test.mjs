import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = new URL('./hooks/comment-only-removal.mjs', import.meta.url).pathname;
const SETTINGS = new URL('../.claude/settings.json', import.meta.url).pathname;

const run = (event) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), encoding: 'utf8' });
const hook = (event) => {
  const res = run(event);
  assert.equal(res.status, 0, res.stderr);
  return res.stdout ? { warned: true, ...JSON.parse(res.stdout).hookSpecificOutput } : { warned: false };
};
const edit = (old_string, new_string, file_path = '/repo/model/x.mjs') => hook({ tool_name: 'Edit', tool_input: { file_path, old_string, new_string } });

const COMMENTED = "// 同じ id が続いたら番号を振る\nconst id = `${base}~${n}`;\n";

test('コメント行を消すだけの編集は止めずに、コメントが要った理由を問い、実装を直すか、消すだけでよい根拠を書くように返す', () => {
  const res = edit(COMMENTED, 'const id = `${base}~${n}`;\n');
  assert.equal(res.warned, true);
  assert.equal(res.hookEventName, 'PreToolUse');
  assert.equal(res.permissionDecision, undefined);
  assert.match(res.additionalContext, /どうしてそのコメントが要ったのか/);
  assert.match(res.additionalContext, /実装を直す/);
  assert.match(res.additionalContext, /消すだけでよい。どの名前や構造がそれを言っているかを答えに書く/);
});

test('行末のコメントや複数行のコメントを消すだけの編集にも返す', () => {
  assert.equal(edit('const a = 1; // 秒\n', 'const a = 1;\n').warned, true);
  assert.equal(edit('/**\n * 説明\n */\nexport const a = 1;\n', 'export const a = 1;\n').warned, true);
  assert.equal(hook({ tool_name: 'MultiEdit', tool_input: { file_path: '/repo/x.css', edits: [{ old_string: '/* 余白 */\na { margin: 0 }', new_string: 'a { margin: 0 }' }] } }).warned, true);
});

test('コメントを消すのと一緒に実装を直す編集には何も返さない', () => {
  assert.equal(edit(COMMENTED, 'const numbered = `${base}~${n}`;\n').warned, false);
});

test('コメントに触れない編集、文字列の中の // 、スクリプトでないファイルには何も返さない', () => {
  assert.equal(edit('const a = 1;\n', 'const a = 2;\n').warned, false);
  assert.equal(edit("const url = 'https://example.com';\n", "const url = 'https://example.org';\n").warned, false);
  assert.equal(edit('# 説明\nx = 1\n', 'x = 1\n', '/repo/README.md').warned, false);
});

test('ファイルを書き直すときも、前の中身からコメントを消すだけなら返す', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-hook-'));
  const file = join(dir, 'x.mjs');
  try {
    writeFileSync(file, COMMENTED);
    assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: file, content: 'const id = `${base}~${n}`;\n' } }).warned, true);
    assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: file, content: 'const numbered = `${base}~${n}`;\n' } }).warned, false);
    assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: join(dir, 'new.mjs'), content: 'export const a = 1;\n' } }).warned, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('フックはプロジェクトの設定で、編集と書き込みの前に走る', () => {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  const entry = settings.hooks.PreToolUse.find((h) => h.hooks.some((c) => c.command.includes('scripts/hooks/comment-only-removal.mjs')));
  assert.deepEqual(entry.matcher.split('|').toSorted(), ['Edit', 'MultiEdit', 'Write']);
});
