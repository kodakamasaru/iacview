#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const SCRIPT_OR_STYLE = /\.(?:mjs|cjs|js|css)$/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;
const TRAILING_COMMENT = /(?<=[;,{}()[\]])\s*\/\/.*$/;
const MESSAGE = [
  'コメントを消すだけの編集は止めた。',
  'コメントが要ったのは、実装が分かりにくいから。説明していたことを、名前・関数の分け方・型・テストで表すように実装を直し、その結果としてコメントを消す。',
  '外部の制約なら、出典の URL だけを残す。',
].join('\n');

const commentCount = (text) => text.split('\n').filter((line) => COMMENT_LINE.test(line) || TRAILING_COMMENT.test(line)).length;

const code = (text) =>
  text
    .split('\n')
    .filter((line) => !COMMENT_LINE.test(line))
    .map((line) => line.replace(TRAILING_COMMENT, '').trimEnd())
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim();

const onlyDropsComments = (before, after) => commentCount(after) < commentCount(before) && code(before) === code(after);

function changesOf({ tool_name: tool, tool_input: input }) {
  if (tool === 'Edit') return [[input.old_string, input.new_string]];
  if (tool === 'MultiEdit') return input.edits.map((edit) => [edit.old_string, edit.new_string]);
  if (tool === 'Write' && existsSync(input.file_path)) return [[readFileSync(input.file_path, 'utf8'), input.content]];
  return [];
}

const event = JSON.parse(readFileSync(0, 'utf8'));
if (SCRIPT_OR_STYLE.test(event.tool_input?.file_path ?? '') && changesOf(event).some(([before, after]) => onlyDropsComments(before ?? '', after ?? ''))) {
  console.error(MESSAGE);
  process.exit(2);
}
