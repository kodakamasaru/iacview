#!/usr/bin/env node
// 使い方:
//   node model/cli.mjs <plan.json> [tf-dir]           > model.json   抽出と導出をまとめて行う
//   node model/cli.mjs extract <plan.json> [tf-dir]   > facts.json   依存関係の正本だけを作る
//   node model/cli.mjs derive <facts.json>            > model.json   正本からモデルを作る（plan は読まない）
//   node model/cli.mjs diff <before.facts.json> <after.facts.json> > model.json   2つの時点の差分を付けたモデルを作る
// tf-dir（plan を取ったディレクトリ）を渡すと、ソースのコード片と locals（モジュールの中も含む）を読んで参照の解決に使う。
import { readFileSync } from 'node:fs';
import { extractFacts, FACTS_SCHEMA } from './extract/facts.mjs';
import { deriveModel } from './derive/model.mjs';
import { deriveDiffModel } from './derive/diff.mjs';
import { scanStack } from './extract/source.mjs';

const USAGE = 'usage: infralens [extract] <plan.json> [tf-dir] | infralens derive <facts.json> | infralens diff <before.facts.json> <after.facts.json>';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function extract(planPath, tfDir) {
  const { sources, ...scanned } = tfDir ? scanStack(tfDir) : { sources: {} };
  return extractFacts(readJson(planPath), sources, scanned);
}

function readFacts(path) {
  const facts = readJson(path);
  if (facts?.schema !== FACTS_SCHEMA) throw new Error(`${path} は正本（${FACTS_SCHEMA}）ではありません（schema: ${facts?.schema ?? 'なし'}）`);
  return facts;
}

const COMMANDS = Object.freeze({
  extract: ([planPath, tfDir]) => planPath && extract(planPath, tfDir),
  derive: ([factsPath]) => factsPath && deriveModel(readFacts(factsPath)),
  diff: ([beforePath, afterPath]) => beforePath && afterPath && deriveDiffModel(readFacts(beforePath), readFacts(afterPath)),
});

const [first, ...rest] = process.argv.slice(2);
const command = COMMANDS[first] ?? ((args) => args[0] && deriveModel(extract(...args)));
const args = first in COMMANDS ? rest : [first, ...rest];

try {
  const output = command(args);
  if (!output) {
    console.error(USAGE);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
} catch (err) {
  console.error(`infralens: ${err.message}`);
  process.exit(1);
}
