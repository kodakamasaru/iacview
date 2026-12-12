#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const SCRIPT_OR_STYLE = /\.(?:mjs|cjs|js|css)$/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;
const TRAILING_COMMENT = /(?<=[;,{}()[\]])\s*\/\/.*$/;
const WARNING = [
  'コメントを消すだけの編集になっている。まず、どうしてそのコメントが要ったのかを考える。目指すのは、コメントなしで読み手に伝わる実装。',
  '- コードがすでに同じことを言っているなら、消すだけでよい。どの名前や構造がそれを言っているかを答えに書く',
  '- そうでなければ実装を直す。例えば、処理を単純にする、要らないコードを消す、名前を変える、関数・型・定数・表で表す、正しい層や置き場所に移す、lint やテストにする',
  '- 外部の制約なら、出典の URL だけを残す',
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
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: WARNING } }));
}
