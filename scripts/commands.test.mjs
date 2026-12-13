import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIPPED = new Set(['node_modules', 'dist', '.git', 'fixtures', 'samples', 'infra', 'golden', 'e2e-report', 'public']);
const TEXT = /\.(?:m?js|md|ya?ml|json)$|^pre-commit$/;
const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;

function* walk(dir) {
  for (const entry of readdirSync(join(ROOT, dir))) {
    if (SKIPPED.has(entry)) continue;
    const path = dir ? `${dir}/${entry}` : entry;
    if (statSync(join(ROOT, path)).isDirectory()) yield* walk(path);
    else if (TEXT.test(entry) && entry !== 'pnpm-lock.yaml') yield path;
  }
}

const mentions = [...walk('')].flatMap((path) => [...readFileSync(join(ROOT, path), 'utf8').matchAll(/(\S?)pnpm run (?:--silent )?([\w:-]+)/g)].map(([text, before, name]) => ({ path, text, before, name })));

test('案内やスクリプトに書いた pnpm run は、どれも package.json にあるスクリプトを指す', () => {
  assert.ok(mentions.length > 0);
  assert.deepEqual(mentions.filter(({ before, name }) => /\w/.test(before) || !Object.hasOwn(scripts, name)).map(({ path, text }) => `${path}: ${text}`), []);
});
