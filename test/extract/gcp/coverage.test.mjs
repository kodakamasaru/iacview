import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../model/extract/iac/intermediate.mjs';
import { modelOf } from '../../support/input.mjs';

const listed = readFileSync(new URL('../../fixtures/coverage/gcp.txt', import.meta.url), 'utf8').trim().split('\n');
const iconFile = (icon) => new URL(`../../../viewer/public/icons/${icon}.svg`, import.meta.url);
const factsOfResources = (resources) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), {});
const facts = factsOfResources(listed.map((type) => ({ type, name: 'x', values: {} })));
const model = modelOf(facts);
const nodeIds = new Set(facts.resources.filter((r) => r.node).map((r) => r.id));
const nodes = model.nodes.filter((n) => nodeIds.has(n.id));

const EXCLUDED = ['google_batch_job', 'google_billing_account', 'google_compute_disk_hyperdisk', 'google_organization', 'google_sql_mysql', 'google_sql_postgres', 'google_vertex_ai_model', 'google_video_transcoder_job', 'google_video_transcoder_job_template'];

test('一覧の種類は、除外したものを除いて、ノードか部品として読む', () => {
  assert.deepEqual(Object.keys(facts.meta.unsupported).sort(), EXCLUDED);
  assert.deepEqual(EXCLUDED.filter((type) => !listed.includes(type)), []);
});

test('ノードは表示の行とアイコンのファイルを持つ', () => {
  assert.ok(nodes.length > 150);
  nodes.forEach((n) => {
    assert.notEqual(n.kind, n.type, n.type);
    assert.ok(n.icon?.startsWith('gcp-'), n.type);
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

test('配線を読む種類はノードになり、ノードの間に流れを引く', () => {
  const wired = ['google_pubsub_subscription', 'google_cloudfunctions2_function', 'google_cloudfunctions_function', 'google_eventarc_trigger', 'google_cloud_scheduler_job', 'google_logging_project_sink', 'google_logging_folder_sink', 'google_logging_organization_sink'];
  assert.deepEqual(wired.filter((type) => !nodeIds.has(`${type}.x`)), []);
  const topic = { type: 'google_pubsub_topic', name: 't', values: { name: 't' } };
  const subscription = { type: 'google_pubsub_subscription', name: 's', values: { name: 's' }, expressions: { topic: reference('google_pubsub_topic.t.id', 'google_pubsub_topic.t') } };
  const flows = factsOfResources([topic, subscription]).relations.filter((r) => r.type === 'flow');
  assert.deepEqual(flows.map((r) => `${r.from} ${r.to} ${r.detail.label}`), ['google_pubsub_topic.t google_pubsub_subscription.s 配信']);
});
