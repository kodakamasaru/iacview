import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { evaluate } from '../model/evaluate/evaluate.mjs';
import { deriveDiffModel } from '../model/derive/diff.mjs';
import { ANY_TARGET, INTERNET_ID, VALUE_ENDPOINTS } from '../model/schema.mjs';
import { factsOf, factsOfPath, modelOf } from './support/inputs/input.mjs';

const FIXTURES = new URL('./fixtures/', import.meta.url).pathname;
const BASES = new Set(['declared', 'resolved', 'inferred']);
const EMPTY = mkdtempSync(join(tmpdir(), 'iacview-no-source-'));
const NO_CHANGE = { added: 0, removed: 0, changed: 0 };

function* plans(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* plans(path);
    else if (entry === 'plan.json') yield path;
  }
}

for (const path of plans(FIXTURES)) {
  const name = path.slice(FIXTURES.length);
  test(`正本の確度: ${name}`, () => {
    const facts = factsOfPath(path, dirname(path));
    const unknownBasis = facts.relations.filter((r) => !BASES.has(r.basis)).map((r) => `${r.id}: ${r.basis}`);
    const inferredWithoutRule = facts.relations.filter((r) => r.basis === 'inferred' && !r.rule).map((r) => r.id);
    assert.deepEqual(unknownBasis, []);
    assert.deepEqual(inferredWithoutRule, []);
  });
}

const reversedModule = (mod) => mod && { ...mod, resources: mod.resources?.toReversed(), child_modules: mod.child_modules?.map(reversedModule).toReversed() };
const reversedConfig = (mod) =>
  mod && {
    ...mod,
    resources: mod.resources?.toReversed(),
    module_calls: mod.module_calls && Object.fromEntries(Object.entries(mod.module_calls).toReversed().map(([name, call]) => [name, { ...call, module: reversedConfig(call.module) }])),
  };

function reversedPlan(plan) {
  return {
    ...plan,
    resource_changes: plan.resource_changes?.toReversed(),
    planned_values: plan.planned_values && { ...plan.planned_values, root_module: reversedModule(plan.planned_values.root_module) },
    prior_state: plan.prior_state?.values && { ...plan.prior_state, values: { ...plan.prior_state.values, root_module: reversedModule(plan.prior_state.values.root_module) } },
    configuration: plan.configuration && { ...plan.configuration, root_module: reversedConfig(plan.configuration.root_module) },
  };
}

const withoutResource = (mod, address) => mod && { ...mod, resources: mod.resources?.filter((r) => r.address !== address), child_modules: mod.child_modules?.map((child) => withoutResource(child, address)) };
const resourcesOf = (mod) => (mod ? [...(mod.resources ?? []), ...(mod.child_modules ?? []).flatMap(resourcesOf)] : []);

function deletedPlan(plan, address) {
  const resource = resourcesOf(plan.planned_values.root_module).find((r) => r.address === address);
  const priorRoot = plan.prior_state?.values?.root_module ?? {};
  const change = { address, mode: resource.mode, type: resource.type, name: resource.name, change: { actions: ['delete'], before: resource.values, after: null, after_unknown: {} } };
  return {
    ...plan,
    planned_values: { ...plan.planned_values, root_module: withoutResource(plan.planned_values.root_module, address) },
    prior_state: { ...plan.prior_state, values: { ...plan.prior_state?.values, root_module: { ...priorRoot, resources: [...(priorRoot.resources ?? []), resource] } } },
    resource_changes: [...(plan.resource_changes ?? []).filter((c) => c.address !== address), change],
  };
}

const BROKEN_TEXT = /undefined|NaN|\[object /;

function unknownEverywhere(plan) {
  const unknownOf = (values) => Object.fromEntries(Object.keys(values ?? {}).filter((key) => !['id', 'arn', 'name'].includes(key)).map((key) => [key, true]));
  const blank = (mod) => mod && { ...mod, resources: mod.resources?.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values ?? {}).filter(([key]) => ['id', 'arn', 'name'].includes(key))) })), child_modules: mod.child_modules?.map(blank) };
  return {
    ...plan,
    planned_values: { ...plan.planned_values, root_module: blank(plan.planned_values.root_module) },
    resource_changes: resourcesOf(plan.planned_values.root_module).map((r) => ({ address: r.address, mode: r.mode, type: r.type, name: r.name, change: { actions: ['create'], before: null, after: {}, after_unknown: unknownOf(r.values) } })),
  };
}

function brokenTexts(facts) {
  const texts = (settings) => (settings ?? []).flatMap((item) => [item.value, ...texts(item.children)]);
  return facts.resources.flatMap((r) => [r.summary, ...texts(r.settings)].filter((text) => typeof text === 'string' && BROKEN_TEXT.test(text)).map((text) => `${r.id}: ${text}`));
}

const terraformPlans = [...plans(FIXTURES)].filter((path) => JSON.parse(readFileSync(path, 'utf8')).planned_values);
const keyOf = (x) => JSON.stringify([x.rule, x.target]);
const isProblem = (x) => x.severity !== 'unevaluated';

for (const path of terraformPlans) {
  const name = path.slice(FIXTURES.length);
  const dir = dirname(path);
  const facts = factsOfPath(path, dir);

  test(`plan の並び順で図が変わらない: ${name}`, () => {
    const reversed = factsOf(reversedPlan(JSON.parse(readFileSync(path, 'utf8'))), { dir, name: 'plan.json' });
    assert.deepEqual(modelOf(reversed), modelOf(facts));
  });

  test(`plan で削除するリソースは、どこにも出ない: ${name}`, () => {
    const plan = JSON.parse(readFileSync(path, 'utf8'));
    const victim = facts.resources.find((r) => r.node && resourcesOf(plan.planned_values.root_module).some((x) => x.address === r.id))?.id;
    if (!victim) return;
    const deleted = factsOf(deletedPlan(plan, victim), { dir, name: 'plan.json' });
    assert.deepEqual(deleted.resources.filter((r) => r.id === victim).map((r) => r.id), []);
    assert.deepEqual(deleted.relations.filter((r) => r.from === victim || r.to === victim).map((r) => r.id), []);
  });

  test(`まとめと設定の文字列に、値の無い印が出ない（値が未確定でも）: ${name}`, () => {
    const plan = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(brokenTexts(facts), []);
    assert.deepEqual(brokenTexts(factsOf(unknownEverywhere(plan), { dir, name: 'plan.json' })), []);
  });

  test(`同じ時点どうしの差分は無い: ${name}`, () => {
    const findings = evaluate(facts);
    const { diff } = deriveDiffModel(facts, facts, findings, findings).meta;
    assert.deepEqual(diff, { edges: NO_CHANGE, nodes: NO_CHANGE, findings: { added: 0, removed: 0 }, resolvedFindings: [] });
  });

  test(`ソースを外しても問題は黙って消えず、未評価として残る: ${name}`, () => {
    const withoutSource = new Set(evaluate(factsOf(readFileSync(path, 'utf8'), { dir: EMPTY, name: 'plan.json' })).map(keyOf));
    const lost = evaluate(facts).filter(isProblem).filter((x) => !withoutSource.has(keyOf(x))).map((x) => `${x.rule} ${x.target} ${x.message}`);
    assert.deepEqual(lost, []);
  });
}

for (const path of plans(FIXTURES)) {
  test(`関係の端は、正本のリソースかスキーマの決めた端点: ${path.slice(FIXTURES.length)}`, () => {
    const facts = factsOfPath(path, dirname(path));
    const known = new Set([...facts.resources.map((r) => r.id), ...Object.keys(facts.configs), INTERNET_ID, ANY_TARGET]);
    const isEndpoint = (id) => known.has(id) || VALUE_ENDPOINTS.some((kind) => kind.matches(id));
    assert.deepEqual(facts.relations.flatMap((r) => [r.from, r.to].filter((id) => !isEndpoint(id)).map((id) => `${r.type} ${id}`)), []);
  });
}

const ALL_RULES = { rules: { 'pattern-permission': 'warning', 'unknown-permission': 'warning' } };

for (const path of plans(FIXTURES)) {
  const name = path.slice(FIXTURES.length);
  const facts = factsOfPath(path, dirname(path));
  const model = modelOf(facts, ALL_RULES);

  test(`指摘の対象は、どれかの図に描かれる: ${name}`, () => {
    const drawn = new Set(Object.entries(model.views).filter(([view]) => view !== 'index').flatMap(([, v]) => v.nodes));
    assert.deepEqual(model.findings.filter((x) => !drawn.has(x.target)).map((x) => `${x.rule} ${x.target}`), []);
  });

  test(`別のノードが同じ表示名にならない: ${name}`, () => {
    const labelOf = (n) => (n.type === 'region' ? `${n.kind}|${n.id}` : `${n.kind}|${n.name}`);
    const same = [...Map.groupBy(model.nodes, labelOf)].filter(([, group]) => group.length > 1).map(([label, group]) => `${label}: ${group.map((n) => n.id).join(', ')}`);
    assert.deepEqual(same, []);
  });
}

for (const path of plans(FIXTURES)) {
  test(`権限の表は、正本の権限をどれも行に載せる: ${path.slice(FIXTURES.length)}`, () => {
    const facts = factsOfPath(path, dirname(path));
    const listed = new Set(modelOf(facts).views.permission.table.rows.flatMap((row) => row.via));
    assert.deepEqual(facts.relations.filter((r) => r.type === 'grant' && !listed.has(r.id)).map((r) => r.id), []);
  });
}

for (const path of plans(FIXTURES)) {
  test(`権限の表で対象が空の行は、外部の対象か、役割の基本の権限だけ（ほかは図の線になる）: ${path.slice(FIXTURES.length)}`, () => {
    const rows = modelOf(factsOfPath(path, dirname(path))).views.permission.table.rows;
    assert.deepEqual(rows.filter((row) => !row.target && !row.outside && !row.serviceOperation).map((row) => row.id), []);
  });
}
