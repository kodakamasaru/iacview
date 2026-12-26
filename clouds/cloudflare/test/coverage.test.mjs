import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../iac/intermediate.mjs';
import { modelOf } from '../../../test/support/inputs/input.mjs';

const listed = readFileSync(new URL('./coverage/cloudflare.txt', import.meta.url), 'utf8').trim().split('\n');
const iconFile = (icon) => new URL(`../icons/${icon.slice('cloudflare-'.length)}/${icon}.svg`, import.meta.url);
const factsOfResources = (resources) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), {});
const facts = factsOfResources(listed.map((type) => ({ type, name: 'x', values: {} })));
const model = modelOf(facts);
const nodeIds = new Set(facts.resources.filter((r) => r.node).map((r) => r.id));
const nodes = model.nodes.filter((n) => nodeIds.has(n.id));

test('一覧の種類は、すべてノードか部品として読む', () => {
  assert.deepEqual(Object.keys(facts.meta.unsupported), []);
});

test('ノードは表示の行とアイコンのファイルを持つ', () => {
  assert.ok(nodes.length > 60);
  nodes.forEach((n) => {
    assert.notEqual(n.kind, n.type, n.type);
    assert.ok(n.icon?.startsWith('cloudflare-'), n.type);
    assert.ok(existsSync(iconFile(n.icon)), `${n.type} ${n.icon}`);
  });
});

test('アイコンは viewBox と同じ width / height を持つ', () => {
  nodes.forEach((n) => {
    const svg = readFileSync(iconFile(n.icon), 'utf8');
    const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    assert.ok(svg.includes(`width="${w}"`) && svg.includes(`height="${h}"`), n.type);
  });
});

test('アカウントの ID で枠を分け、ゾーンを参照するものはゾーンのアカウントに入る', () => {
  const zone = { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com', account: { id: 'acc1' } } };
  const worker = { type: 'cloudflare_workers_script', name: 'w', values: { script_name: 'api', account_id: 'acc1' } };
  const balancer = { type: 'cloudflare_load_balancer', name: 'lb', values: { name: 'www' }, expressions: { zone_id: reference('cloudflare_zone.z.id', 'cloudflare_zone.z') } };
  const other = { type: 'cloudflare_r2_bucket', name: 'b', values: { name: 'logs', account_id: 'acc2' } };
  const { resources } = factsOfResources([zone, worker, balancer, other]);
  assert.deepEqual(resources.map((r) => `${r.id} ${r.account}`).toSorted(), ['cloudflare_load_balancer.lb acc1', 'cloudflare_r2_bucket.b acc2', 'cloudflare_workers_script.w acc1', 'cloudflare_zone.z acc1']);
});

