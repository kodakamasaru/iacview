import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = new URL('./hooks/comment-only-removal.mjs', import.meta.url).pathname;
const SETTINGS = new URL('../.claude/settings.json', import.meta.url).pathname;

const hook = (event) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), encoding: 'utf8' });
const edit = (old_string, new_string, file_path = '/repo/model/x.mjs') => hook({ tool_name: 'Edit', tool_input: { file_path, old_string, new_string } });

const COMMENTED = "// 同じ id が続いたら番号を振る\nconst id = `${base}~${n}`;\n";

test('コメント行を消すだけの編集は止め、実装を直すように返す', () => {
  const res = edit(COMMENTED, 'const id = `${base}~${n}`;\n');
  assert.equal(res.status, 2);
  assert.match(res.stderr, /コメントを消すだけの編集は止めた/);
  assert.match(res.stderr, /実装を直し/);
});

test('行末のコメントや複数行のコメントを消すだけの編集も止める', () => {
  assert.equal(edit('const a = 1; // 秒\n', 'const a = 1;\n').status, 2);
  assert.equal(edit('/**\n * 説明\n */\nexport const a = 1;\n', 'export const a = 1;\n').status, 2);
  assert.equal(hook({ tool_name: 'MultiEdit', tool_input: { file_path: '/repo/x.css', edits: [{ old_string: '/* 余白 */\na { margin: 0 }', new_string: 'a { margin: 0 }' }] } }).status, 2);
});

test('コメントを消すのと一緒に実装を直す編集は通す', () => {
  assert.equal(edit(COMMENTED, 'const numbered = `${base}~${n}`;\n').status, 0);
});

test('コメントに触れない編集、文字列の中の // 、スクリプトでないファイルは通す', () => {
  assert.equal(edit('const a = 1;\n', 'const a = 2;\n').status, 0);
  assert.equal(edit("const url = 'https://example.com';\n", "const url = 'https://example.org';\n").status, 0);
  assert.equal(edit('# 説明\nx = 1\n', 'x = 1\n', '/repo/README.md').status, 0);
});

test('ファイルを書き直すときも、前の中身からコメントを消すだけなら止める', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-hook-'));
  const file = join(dir, 'x.mjs');
  try {
    writeFileSync(file, COMMENTED);
    assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: file, content: 'const id = `${base}~${n}`;\n' } }).status, 2);
    assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: file, content: 'const numbered = `${base}~${n}`;\n' } }).status, 0);
    assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: join(dir, 'new.mjs'), content: 'export const a = 1;\n' } }).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('フックはプロジェクトの設定で、編集と書き込みの前に走る', () => {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  const entry = settings.hooks.PreToolUse.find((h) => h.hooks.some((c) => c.command.includes('scripts/hooks/comment-only-removal.mjs')));
  assert.deepEqual(entry.matcher.split('|').toSorted(), ['Edit', 'MultiEdit', 'Write']);
});
