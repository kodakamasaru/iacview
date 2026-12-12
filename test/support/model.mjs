import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { toPlan } from '../../model/extract/iac/intermediate.mjs';
import { FACTS_SCHEMA } from '../../model/schema.mjs';
import { factsOfPath, planDocument } from './input.mjs';

export const refs = (...r) => ({ references: r });
export const cfg = (address, type, expressions = {}, extra = {}) => ({ address, type, name: address.split('.').at(-1), mode: 'managed', expressions, ...extra });
export const val = (address, type, values = {}, extra = {}) => ({ address, type, name: address.replace(/\[.*\]$/, '').split('.').at(-1), mode: 'managed', values, ...extra });

export function makePlan({ root, planned, changes = [], variables = {} }) {
  return {
    configuration: { root_module: root, provider_config: { aws: { expressions: { region: { constant_value: 'ap-northeast-1' } } } } },
    planned_values: { root_module: { resources: planned } },
    resource_changes: changes,
    variables,
  };
}

export const edgesOf = (edges) => edges.map((e) => `${e.source} -> ${e.target}`);
export const relationsOf = (facts, type) => facts.relations.filter((r) => r.type === type);
export const pairsOf = (facts, type) => relationsOf(facts, type).map((r) => `${r.from} -> ${r.to}`);

export function withSourceDir(files, read) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-model-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    return read(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function factsWithSource(plan, files) {
  return withSourceDir({ ...files, 'plan.json': JSON.stringify(planDocument(plan)) }, (dir) => factsOfPath(join(dir, 'plan.json'), dir));
}

export const planOfResources = (resources) => toPlan({ resources, generatedFrom: 'test' });

export function fact(id, type, extra = {}) {
  const name = id.split('.').at(-1);
  return { id, type, managed: true, name, nameHints: [name], node: true, displayName: name, values: {}, ...extra };
}

export const relation = (type, from, to, detail = {}, evidence = [{ address: from }]) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'resolved', detail, evidence });

export function factsDocument({ resources = [], relations = [], configs = {}, region = 'ap-northeast-1' }) {
  return { schema: FACTS_SCHEMA, meta: { region, accounts: {}, generatedFrom: 'test', unsupported: {}, unreadModules: [] }, resources, relations, sources: {}, sourceAliases: {}, configs };
}
