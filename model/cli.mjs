#!/usr/bin/env node
// 使い方:
//   node model/cli.mjs <入力> [ソースのディレクトリ]          > model.json   抽出と導出をまとめて行う
//   node model/cli.mjs extract <入力> [ソースのディレクトリ]  > facts.json   依存関係の正本だけを作る
//   入力は extract/iac/load.mjs が判別する。複数のスタックは --stack <名前>=<ファイル>[:<ディレクトリ>] を繰り返す
//   Terraform の仲間（OpenTofu、Terragrunt、CDK for Terraform）の使い方:
//     tofu plan -out=plan.out && tofu show -json plan.out > plan.json
//     node model/cli.mjs plan.json . > model.json
//     terragrunt run --all --non-interactive --out-dir . --json-out-dir . -- plan     各ユニットに tfplan.json を書く
//     node model/cli.mjs <ユニットを含むディレクトリ> > model.json                    terragrunt.hcl から見つけて 1 枚にまとめる
//     cdktf synth && cd cdktf.out/stacks/<スタック> && terraform init && terraform plan -out=plan.out && terraform show -json plan.out > plan.json
//     node model/cli.mjs cdktf.out/stacks/<スタック>/plan.json cdktf.out/stacks/<スタック> > model.json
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
import { mergeStacks, readStack } from './extract/iac/load.mjs';

const USAGE = 'usage: infralens [extract] <input> [dir] [--stack <name>=<file>[:<dir>]] | infralens evaluate <facts.json> | infralens derive <facts.json> | infralens diff <before.facts.json> <after.facts.json> [--config <path>]';
const DEFAULT_CONFIG = 'infralens.json';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** --stack <名前>=<ファイル>[:<ディレクトリ>] を読み、1 つにまとめる */
function readStacks(specs) {
  return specs.map((spec) => {
    const [, name, path, dir] = spec.match(/^([^=]+)=([^:]+)(?::(.+))?$/) ?? [];
    if (!name) throw new Error(`--stack の形式: ${spec}`);
    return { name, ...readStack(path, dir) };
  });
}

function extract(input, dir, stacks) {
  const { plan, sources, ...scanned } = stacks.length ? mergeStacks(readStacks(stacks)) : readStack(input, dir);
  const facts = extractFacts(plan, sources, scanned);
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
  extract: ([input, dir], { stack }) => (input || stack.length) && extract(input, dir, stack),
  evaluate: ([factsPath], { config }) => factsPath && evaluate(readFacts(factsPath), readConfig(config)),
  derive: ([factsPath], { config }) => factsPath && toModel(readFacts(factsPath), config),
  diff: ([beforePath, afterPath]) => beforePath && afterPath && deriveDiffModel(readFacts(beforePath), readFacts(afterPath)),
});

const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: 'string' }, stack: { type: 'string', multiple: true, default: [] } } });
const [first, ...rest] = positionals;
const command = COMMANDS[first] ?? (([input, dir], { config, stack }) => (input || stack.length) && toModel(extract(input, dir, stack), config));
const args = first in COMMANDS ? rest : positionals;

try {
  const output = command(args, values);
  if (!output) {
    console.error(USAGE);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
} catch (err) {
  console.error(`infralens: ${err.message}`);
  process.exit(1);
}
