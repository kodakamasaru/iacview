// IaC → 抽出器 → 正本 → 評価器 → 表示器 の境界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { extractFacts, FACTS_SCHEMA } from './extract/facts.mjs';
import { deriveModel } from './derive/model.mjs';
import { DEFAULT_RULES } from './evaluate/rules.mjs';
import { scanStack } from './extract/source.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const BASES = new Set(['declared', 'resolved', 'inferred']);

function infraFacts() {
  const { sources, ...scanned } = scanStack(join(ROOT, 'infra'));
  return extractFacts(JSON.parse(readFileSync(join(ROOT, 'infra/plan.json'), 'utf8')), sources, scanned);
}

const allEdges = (model) => Object.values(model.views).flatMap((v) => v.edges);

/** その層のファイルが import している、自分の層の外のモジュールのうち、許可されていないもの */
function forbiddenImports(layer, allowed) {
  const dir = new URL(`./${layer}/`, import.meta.url).pathname;
  const sources = readdirSync(dir).filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs'));
  return sources.flatMap((name) =>
    [...readFileSync(join(dir, name), 'utf8').matchAll(/^import .* from '([^']+)';$/gm)]
      .map((m) => m[1])
      .filter((spec) => !spec.startsWith('./') && !spec.startsWith('node:') && !allowed.some((a) => spec.startsWith(a)))
      .map((spec) => `${name}: ${spec}`),
  );
}

test('正本の問い合わせは、どの層にも依存しない', () => {
  assert.deepEqual(forbiddenImports('facts', ['../catalog.mjs']), []);
});

test('抽出器は、評価器と表示器を知らない', () => {
  assert.deepEqual(forbiddenImports('extract', ['../catalog.mjs']), []);
});

test('評価器は正本だけを読み、抽出器と表示器を知らない', () => {
  assert.deepEqual(forbiddenImports('evaluate', ['../catalog.mjs', '../facts/']), []);
});

test('表示器は plan と評価のルールを読まない（抽出器と評価器を import しない）', () => {
  assert.deepEqual(forbiddenImports('derive', ['../catalog.mjs', '../facts/']), []);
});

// 判定の語彙。表示器に現れたら、評価器に置くべき判定が表示器に入っている
const JUDGEMENT_IN_DISPLAY = [/⚠/, /危険/, /category: 'warning'/, /cat-warning/, /publicly_accessible/, /AdministratorAccess/];

function sourcesIn(dir) {
  const root = new URL(dir, import.meta.url).pathname;
  return readdirSync(root).filter((name) => /\.m?js$/.test(name) && !name.includes('.test.')).map((name) => ({ name: `${dir}${name}`, text: readFileSync(join(root, name), 'utf8') }));
}

test('表示器のコードに、判定の語彙とルールの ID が現れない', () => {
  const ruleIds = DEFAULT_RULES.map((rule) => new RegExp(`'${rule.id}'`));
  const found = [...sourcesIn('./derive/'), ...sourcesIn('../viewer/src/')].flatMap(({ name, text }) =>
    [...JUDGEMENT_IN_DISPLAY, ...ruleIds].filter((pattern) => pattern.test(text)).map((pattern) => `${name}: ${pattern}`),
  );
  assert.deepEqual(found, []);
});

test('重大度を決められるのは評価器だけ（抽出器と表示器は severity を定義しない）', () => {
  const found = [...sourcesIn('./extract/'), ...sourcesIn('./facts/'), ...sourcesIn('./derive/')].filter(({ text }) => /\bseverity\b/.test(text)).map(({ name }) => name);
  assert.deepEqual(found, []);
});

test('表示器は指摘を判定せず、受け取ったままモデルに載せる', () => {
  const findings = [{ rule: 'x', severity: 'error', target: 'y', message: 'z', evidence: [] }];
  assert.deepEqual(deriveModel(infraFacts(), findings).findings, findings);
  assert.deepEqual(deriveModel(infraFacts()).findings, []);
});

test('正本は JSON にしても同じモデルになる（ファイルに書き出して導出だけやり直せる）', () => {
  const facts = infraFacts();
  assert.deepEqual(deriveModel(JSON.parse(JSON.stringify(facts))), JSON.parse(JSON.stringify(deriveModel(facts))));
});

test('正本の関係は、確度と根拠を持ち、id が重ならない。表示のための情報（サブネット層・ラベル）は持たない', () => {
  const facts = infraFacts();
  assert.equal(facts.schema, FACTS_SCHEMA);
  assert.ok(facts.relations.length > 0);
  assert.equal(new Set(facts.relations.map((r) => r.id)).size, facts.relations.length);
  facts.relations.forEach((r) => {
    assert.ok(BASES.has(r.basis), `${r.id}: basis = ${r.basis}`);
    assert.equal(Boolean(r.rule), r.basis === 'inferred', `${r.id}: 推定なのに規則が無い、または推定でないのに規則がある`);
    assert.ok(r.evidence.length > 0 && r.evidence.every((ev) => ev.address), `${r.id}: 根拠が無い`);
    assert.ok(![r.from, r.to].some((id) => id.startsWith('tier:') || id.startsWith('region:')), `${r.id}: 図の枠を指している`);
    assert.equal(r.detail.label === undefined || r.type === 'flow', true, `${r.id}: 表示用のラベルを持っている`);
  });
  assert.ok(facts.resources.every((r) => r.kind === undefined && r.category === undefined), '正本のリソースが図の種類名を持っている');
});

test('導出した線は確度を持ち、via で正本の関係をたどれる。推定した線は規則を持ち、組み合わせた依存は事実として扱う', () => {
  const facts = infraFacts();
  const ids = new Set(facts.relations.map((r) => r.id));
  const edges = allEdges(deriveModel(facts));
  edges.forEach((e) => {
    assert.ok(BASES.has(e.basis), `${e.id}: basis = ${e.basis}`);
    assert.equal(e.inferred, e.basis === 'inferred', `${e.id}: inferred と basis が食い違う`);
    e.via.forEach((id) => assert.ok(ids.has(id), `${e.id}: 正本に無い関係 ${id}`));
  });
  edges
    .filter((e) => e.basis === 'inferred')
    .forEach((e) => {
      assert.ok(e.rule, `${e.id}: 推定の規則が無い`);
      assert.ok(e.via.length > 0, `${e.id}: 推定の根拠が無い`);
    });
  // 参照と権限・SG を組み合わせた依存の線は、事実の組み合わせ（resolved）で、根拠を2つ以上持つ
  const composed = deriveModel(facts).views.data.edges.filter((e) => e.via.some((id) => id.startsWith('references:')));
  assert.ok(composed.length > 0);
  composed.forEach((e) => {
    assert.equal(e.basis, 'resolved', `${e.id}: 事実の組み合わせなのに ${e.basis}`);
    assert.ok(e.via.length >= 2, `${e.id}: 組み合わせた根拠が足りない`);
  });
});
