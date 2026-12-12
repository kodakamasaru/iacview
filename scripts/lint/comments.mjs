#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'acorn';

const ROOT = new URL('../..', import.meta.url).pathname;
const SCANNED = ['model', 'viewer/src', 'scripts', 'test', 'vite.config.js'];
const FIXTURES = /(^|\/)fixtures\//;
const ONLY_SOURCE_URLS = /^\s*\*?\s*(?:https?:\/\/\S+\s*)+$/;
const MESSAGE = 'コメント禁止。コメントが要ったのはなぜかを考え、コメントなしで読み手に伝わる実装にする。コードがすでに同じことを言っているなら消すだけでよい。そうでなければ、処理を単純にする、名前や置き場所を変える、関数・型・定数・表で表す、lint やテストにするなどで実装を直す。外部の制約は出典の URL だけを書く';

function* walk(dir) {
  if (!statSync(join(ROOT, dir)).isDirectory()) {
    yield dir;
    return;
  }
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${entry}`;
    if (FIXTURES.test(path)) continue;
    if (statSync(join(ROOT, path)).isDirectory()) yield* walk(path);
    else if (/\.(?:mjs|js|css)$/.test(entry)) yield path;
  }
}

const lineOf = (text, offset) => text.slice(0, offset).split('\n').length;

function scriptComments(text) {
  const found = [];
  parse(text, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, onComment: (block, value, start) => found.push({ value, start, hashbang: start === 0 && text.startsWith('#!') }) });
  return found;
}

const styleComments = (text) => [...text.matchAll(/\/\*([\s\S]*?)\*\//g)].map((m) => ({ value: m[1], start: m.index }));

function commentViolations(path, text) {
  const comments = path.endsWith('.css') ? styleComments(text) : scriptComments(text);
  return comments.filter(({ value, hashbang }) => !hashbang && !ONLY_SOURCE_URLS.test(value)).map(({ start }) => `${path}:${lineOf(text, start)}: ${MESSAGE}`);
}

const given = process.argv.slice(2);
const files = given.length ? given.map((path) => join(process.cwd(), path)) : SCANNED.flatMap((dir) => [...walk(dir)]).map((path) => join(ROOT, path));
const violations = files.flatMap((path) => commentViolations(relative(process.cwd(), path), readFileSync(path, 'utf8')));
for (const line of violations) console.error(line);
if (violations.length) {
  console.error(`${violations.length} 件`);
  process.exit(1);
}
