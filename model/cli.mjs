#!/usr/bin/env node
// 使い方:
//   node model/cli.mjs <plan.json> [tf-dir]           > model.json   抽出と導出をまとめて行う
//   node model/cli.mjs extract <plan.json> [tf-dir]   > facts.json   依存関係の正本だけを作る
//   node model/cli.mjs evaluate <facts.json>          > findings.json  正本を評価して指摘を出す
//   node model/cli.mjs derive <facts.json>            > model.json   正本を評価して、モデルを作る（plan は読まない）
//   node model/cli.mjs diff <before.facts.json> <after.facts.json> > model.json   2つの時点の差分を付けたモデルを作る
// tf-dir（plan を取ったディレクトリ）を渡すと、ソースのコード片と locals（モジュールの中も含む）を読んで参照の解決に使う。
// 評価の設定は --config <path>。無ければカレントディレクトリの infralens.json を読む（evaluate/config.mjs）。
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { extractFacts, FACTS_SCHEMA } from './extract/facts.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { deriveModel } from './derive/model.mjs';
import { deriveDiffModel } from './derive/diff.mjs';
import { scanStack } from './extract/source.mjs';

const USAGE = 'usage: infralens [extract] <plan.json> [tf-dir] | infralens evaluate <facts.json> | infralens derive <facts.json> | infralens diff <before.facts.json> <after.facts.json> [--config <path>]';
const DEFAULT_CONFIG = 'infralens.json';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function extract(planPath, tfDir) {
  const { sources, ...scanned } = tfDir ? scanStack(tfDir) : { sources: {} };
  const facts = extractFacts(readJson(planPath), sources, scanned);
  const unsupported = Object.entries(facts.meta.unsupported).map(([provider, count]) => `${provider} ${count} 件`);
  if (unsupported.length) console.error(`infralens: 未対応のリソース（${unsupported.join('、')}）`);
  if (facts.meta.unreadModules.length) console.error(`infralens: 未読のモジュール（${facts.meta.unreadModules.join('、')}）`);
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

const COMMANDS = Object.freeze({
  extract: ([planPath, tfDir]) => planPath && extract(planPath, tfDir),
  evaluate: ([factsPath], configPath) => factsPath && evaluate(readFacts(factsPath), readConfig(configPath)),
  derive: ([factsPath], configPath) => factsPath && toModel(readFacts(factsPath), configPath),
  diff: ([beforePath, afterPath]) => beforePath && afterPath && deriveDiffModel(readFacts(beforePath), readFacts(afterPath)),
});

const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: 'string' } } });
const [first, ...rest] = positionals;
const command = COMMANDS[first] ?? (([planPath, tfDir], configPath) => planPath && toModel(extract(planPath, tfDir), configPath));
const args = first in COMMANDS ? rest : positionals;

try {
  const output = command(args, values.config);
  if (!output) {
    console.error(USAGE);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
} catch (err) {
  console.error(`infralens: ${err.message}`);
  process.exit(1);
}
