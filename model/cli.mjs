#!/usr/bin/env node
// 使い方:
//   infralens <入力> [ソースのディレクトリ] [-o path]    構成図の HTML を出す（既定は infralens.html）
//   infralens model <入力> [ソースのディレクトリ]        > model.json   抽出と導出をまとめて行う
//   infralens extract <入力> [ソースのディレクトリ]      > facts.json   依存関係の正本だけを作る
//   入力は extract/iac/load.mjs が判別する。- は標準入力。複数のスタックは --stack <名前>=<ファイル>[:<ディレクトリ>] を繰り返す
//   infralens evaluate <facts.json>                      > findings.json  正本を評価して指摘を出す
//   infralens derive <facts.json>                        > model.json   正本を評価して、モデルを作る（plan は読まない）
//   infralens diff <before.facts.json> <after.facts.json> > model.json   2つの時点の差分を付けたモデルを作る
//   --before <入力> を付けると、HTML と model はその入力との差分になる（main の plan と PR の plan など）。指摘は新規と解消を分ける
// ソースのディレクトリを渡すと、コード片と locals（モジュールの中も含む）を読んで参照の解決に使う。
// 評価の設定は --config <path>。無ければカレントディレクトリの infralens.json を読む（evaluate/config.mjs）。
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { extractFacts } from './extract/facts.mjs';
import { FACTS_SCHEMA } from './schema.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { deriveModel } from './derive/model.mjs';
import { deriveDiffModel } from './derive/diff.mjs';
import { renderHtml } from './derive/html.mjs';
import { inputError, mergeStacks, readStack } from './extract/iac/load.mjs';

const USAGE = `usage:
  infralens <input|-> [dir] [-o path] [--force] [--stack <name>=<file>[:<dir>]] [--before <input>[:<dir>]] [--config path]
  infralens model <input|-> [dir] [--stack <name>=<file>[:<dir>]] [--before <input>[:<dir>]] [--config path]
  infralens extract <input|-> [dir] [--stack <name>=<file>[:<dir>]]
  infralens evaluate <facts.json> [--config path]
  infralens derive <facts.json> [--config path]
  infralens diff <before.facts.json> <after.facts.json>`;
const MIN_NODE = 22;
const DEFAULT_CONFIG = 'infralens.json';
const DEFAULT_OUTPUT = 'infralens.html';
const VIEWER = new URL('../dist/index.html', import.meta.url);
const ICONS = new URL('../dist/icons.json', import.meta.url);
const PACKAGE = new URL('../package.json', import.meta.url);

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** --stack <名前>=<ファイル>[:<ディレクトリ>] を読み、1 つにまとめる */
function readStacks(specs) {
  return specs.map((spec) => {
    const [, name, path, dir] = spec.match(/^([^=]+)=([^:]+)(?::(.+))?$/) ?? [];
    if (!name) throw new Error(`--stack の形式: ${spec}`);
    return { name, ...readStack(path, dir) };
  });
}

const STDIN = '標準入力';

async function readStdin() {
  if (process.stdin.isTTY) throw inputError(STDIN, '入力なし');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function readInput(input, dir) {
  if (dir && !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${dir}: ディレクトリなし`);
  if (input === '-') return readStack(STDIN, dir, await readStdin());
  try {
    return readStack(input, dir);
  } catch (err) {
    throw err.code === 'ENOENT' && err.path === input ? inputError(input, 'ファイルなし') : err;
  }
}

/** label は標準エラーの警告の頭（前の時点の読み取りなど） */
async function extract(input, dir, stacks, label = '') {
  const { plan, sources, ...scanned } = stacks.length ? mergeStacks(readStacks(stacks)) : await readInput(input, dir);
  const facts = extractFacts(plan, sources, scanned);
  const unsupported = Object.entries(facts.meta.unsupported).map(([type, count]) => `${type} ${count} 件`);
  if (unsupported.length) console.error(`infralens: ${label}未対応のリソース（${unsupported.join('、')}）`);
  if (facts.meta.unreadReferences) console.error(`infralens: ${label}読めない参照 ${facts.meta.unreadReferences} 件（要ソースのディレクトリ）`);
  if (facts.meta.unreadModules.length) console.error(`infralens: ${label}未読のモジュール（${facts.meta.unreadModules.join('、')}）`);
  return facts;
}

function readFacts(path) {
  const facts = readJson(path);
  if (facts?.schema !== FACTS_SCHEMA) throw new Error(`${path}: 正本以外（schema: ${facts?.schema ?? 'なし'}）`);
  return facts;
}

function readConfig(path) {
  if (path) return readJson(path);
  return existsSync(DEFAULT_CONFIG) ? readJson(DEFAULT_CONFIG) : {};
}

const toModel = (facts, configPath) => deriveModel(facts, evaluate(facts, readConfig(configPath)));

/** 前の時点の入力。<ファイル>[:<ディレクトリ>] */
async function readBefore(spec) {
  const [, path, dir] = spec.match(/^([^:]+)(?::(.+))?$/) ?? [];
  if (!path) throw new Error(`--before の形式: ${spec}`);
  if (path === '-') throw new Error('--before に標準入力は不可');
  return extract(path, dir, [], '前の時点の');
}

/** 後の時点のモデル。--before があれば、その時点との差分を付ける（指摘は後の時点のもの） */
async function modelOf([input, dir], { config, stack, before }) {
  if (before && stack.length) throw new Error('--before と --stack は併用不可');
  const facts = await extract(input, dir, stack);
  if (!before) return toModel(facts, config);
  const beforeFacts = await readBefore(before);
  const settings = readConfig(config);
  return deriveDiffModel(beforeFacts, facts, evaluate(facts, settings), evaluate(beforeFacts, settings));
}

function readViewer() {
  if (!existsSync(VIEWER)) throw new Error('dist/index.html なし（npm run build）');
  return { template: readFileSync(VIEWER, 'utf8'), icons: readJson(ICONS) };
}

function writeNew(path, text, force) {
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${path}: ディレクトリ（-o はファイル名）`);
  try {
    writeFileSync(path, text, { flag: force ? 'w' : 'wx' });
  } catch (err) {
    throw err.code === 'EEXIST' ? new Error(`${path}: 既存のファイル（別名は -o、上書きは --force）`) : new Error(`${path}: 書き込み失敗（${err.code}）`);
  }
}

async function writeHtml([input, dir], { config, stack, before, output = DEFAULT_OUTPUT, force }) {
  const { template, icons } = readViewer();
  writeNew(output, renderHtml(template, await modelOf([input, dir], { config, stack, before }), icons), force);
  console.log(resolve(output));
}

const COMMANDS = Object.freeze({
  model: async ([input, dir], options) => (input || options.stack.length) && modelOf([input, dir], options),
  extract: async ([input, dir], { stack }) => (input || stack.length) && extract(input, dir, stack),
  evaluate: ([factsPath], { config }) => factsPath && evaluate(readFacts(factsPath), readConfig(config)),
  derive: ([factsPath], { config }) => factsPath && toModel(readFacts(factsPath), config),
  diff: ([beforePath, afterPath]) => beforePath && afterPath && deriveDiffModel(readFacts(beforePath), readFacts(afterPath)),
});

const OPTIONS = Object.freeze({
  config: { type: 'string' },
  stack: { type: 'string', multiple: true, default: [] },
  before: { type: 'string' },
  output: { type: 'string', short: 'o' },
  force: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
});

function usageError() {
  console.error(USAGE);
  process.exit(1);
}

async function main() {
  if (Number.parseInt(process.versions.node, 10) < MIN_NODE) throw new Error(`Node ${MIN_NODE} 以降が必要（現在 ${process.version}）`);
  const { values, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS });
  if (values.help) return console.log(USAGE);
  if (values.version) return console.log(readJson(PACKAGE).version);
  const [first, ...rest] = positionals;
  if (!Object.hasOwn(COMMANDS, first ?? '')) return first || values.stack.length ? writeHtml(positionals, values) : usageError();
  if (values.before && first !== 'model') throw new Error(`--before は HTML と model だけ（${first} では不可）`);
  const output = await COMMANDS[first](rest, values);
  if (!output) return usageError();
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

main().catch((err) => {
  console.error(`infralens: ${err.message}`);
  process.exit(1);
});
