import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { mergeStacks, readStack } from '../../../model/extract/iac/load.mjs';

const STYLE = fileURLToPath(new URL('../../fixtures/style/', import.meta.url));

function vpcPlan({ region, variables, prior } = {}) {
  const resource = { address: 'aws_vpc.main', type: 'aws_vpc', name: 'main', mode: 'managed' };
  return {
    format_version: '1.2',
    terraform_version: '1.5.7',
    ...(variables ? { variables } : {}),
    ...(prior ? { prior_state: { values: { root_module: { resources: [prior] } } } } : {}),
    configuration: {
      provider_config: { aws: { name: 'aws', expressions: { region } } },
      root_module: { resources: [{ ...resource, provider_config_key: 'aws', expressions: {} }] },
    },
    planned_values: { root_module: { resources: [{ ...resource, values: { cidr_block: '10.0.0.0/16' } }] } },
    resource_changes: [{ ...resource, change: { actions: ['create'], after: { cidr_block: '10.0.0.0/16' }, after_unknown: { id: true } } }],
  };
}
const tokyo = { constant_value: 'ap-northeast-1' };

test('同じ名前のスタックは、まとめずに止める', () => {
  const stacks = [{ name: 'a', plan: vpcPlan({ region: tokyo }) }, { name: 'a', plan: vpcPlan({ region: tokyo }) }];
  assert.throws(() => mergeStacks(stacks), /スタックの名前が重複または不正: a/);
});

test('アドレスに使えない名前のスタックは止める', () => {
  const stacks = [{ name: 'a.b', plan: vpcPlan({ region: tokyo }) }, { name: 'c', plan: vpcPlan({ region: tokyo }) }];
  assert.throws(() => mergeStacks(stacks), /a\.b/);
});

test('スタックごとに違うリージョンを、それぞれのリソースに残す', () => {
  const stacks = [
    { name: 'tokyo', plan: vpcPlan({ region: tokyo }) },
    { name: 'virginia', plan: vpcPlan({ region: { constant_value: 'us-east-1' } }) },
    { name: 'osaka', plan: vpcPlan({ region: { references: ['var.region'] }, variables: { region: { value: 'ap-northeast-3' } } }) },
    { name: 'london', plan: vpcPlan({ region: { references: ['var.region'] }, variables: { region: { value: 'eu-west-2' } } }) },
  ];
  const { plan, sources } = mergeStacks(stacks);
  const facts = extractFacts(plan, sources);
  const regionOf = (name) => facts.resources.find((r) => r.id === `module.${name}.aws_vpc.main`).region;
  assert.deepEqual(['tokyo', 'virginia', 'osaka', 'london'].map(regionOf), ['ap-northeast-1', 'us-east-1', 'ap-northeast-3', 'eu-west-2']);
  assert.equal(facts.meta.region, 'ap-northeast-1');
});

test('片方のスタックにだけ prior_state があっても、読める', () => {
  const prior = { address: 'data.aws_region.current', type: 'aws_region', name: 'current', mode: 'data', values: { name: 'ap-northeast-1' } };
  const { plan } = mergeStacks([{ name: 'a', plan: vpcPlan({ region: tokyo }) }, { name: 'b', plan: vpcPlan({ region: tokyo, prior }) }]);
  assert.deepEqual(plan.prior_state.values.root_module.child_modules.map((m) => m.address), ['module.b']);
  assert.equal(plan.prior_state.values.root_module.child_modules[0].resources[0].address, 'module.b.data.aws_region.current');
  assert.ok(extractFacts(plan, {}).configs['module.b.data.aws_region.current']);
});

test('ソースと、ソースから読んだものを、スタックのアドレスに付け替える', () => {
  const stacks = [
    {
      name: 'a',
      plan: vpcPlan({ region: tokyo }),
      sources: { 'aws_vpc.main': { file: 'main.tf', line: 1, code: 'a' } },
      locals: { '': { x: ['aws_vpc.main'] }, 'module.net': { y: [] } },
      dynamics: { 'aws_vpc.main': { ingress: [] } },
      unreadModules: ['module.remote'],
    },
    { name: 'b', plan: vpcPlan({ region: tokyo }), sources: { 'aws_vpc.main': { file: 'main.tf', line: 2, code: 'b' } } },
  ];
  const merged = mergeStacks(stacks);
  assert.deepEqual(Object.keys(merged.sources), ['module.a.aws_vpc.main', 'module.b.aws_vpc.main']);
  assert.equal(merged.sources['module.b.aws_vpc.main'].code, 'b');
  assert.deepEqual(Object.keys(merged.locals), ['module.a', 'module.a.module.net']);
  assert.deepEqual(Object.keys(merged.dynamics), ['module.a.aws_vpc.main']);
  assert.deepEqual(merged.unreadModules, ['module.a.module.remote']);
  assert.equal(merged.plan.resource_changes[0].module_address, 'module.a');
});

test('スタックが 1 つなら、ソースから読んだものをそのまま渡す', () => {
  const merged = mergeStacks([{ name: 'a', plan: vpcPlan({ region: tokyo }), sources: {}, locals: { '': { x: [] } }, inputs: {} }]);
  assert.deepEqual(merged.locals, { '': { x: [] } });
  assert.equal(merged.plan.configuration.root_module.resources[0].address, 'aws_vpc.main');
  assert.equal('name' in merged || 'inputs' in merged, false);
});

test('OpenTofu の plan は、プロバイダの取得元で分かる', () => {
  const facts = (variant) => {
    const { plan, sources, ...rest } = readStack(`${STYLE}${variant}/plan.json`, `${STYLE}${variant}`);
    return extractFacts(plan, sources, rest).meta;
  };
  assert.deepEqual([facts('tofu').generatedFrom, facts('tofu').toolVersion], ['tofu show -json', '1.13.2']);
  assert.deepEqual([facts('base').generatedFrom, facts('base').toolVersion], ['terraform show -json', '1.5.7']);
});

test('手書き: BOM 付きの入力も、同じ入口で読む', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-bom-'));
  try {
    const path = join(dir, 'template.json');
    writeFileSync(path, `﻿${readFileSync(fileURLToPath(new URL('../../fixtures/arm/paas.json', import.meta.url)), 'utf8')}`);
    assert.ok(Object.keys(readStack(path).plan.configuration.root_module.resources).length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
