import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, edgesOf, nodeIds, openViewer, press } from '../../../test/support/screens/viewer.mjs';
import { factsOfPath } from '../../../test/support/inputs/input.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';
import { deriveDiffModel } from '../../../model/derive/diff.mjs';

after(closeBrowser);

const INFRA = new URL('../../../infra/', import.meta.url).pathname;
const INFRA_FACTS = factsOfPath(`${INFRA}plan.json`, INFRA);
const infraFacts = () => structuredClone(INFRA_FACTS);
const GRAPH_VIEWS = ['unified', 'flow', 'deploy', 'permission'];
const SECOND_POLICY = 'aws_iam_role_policy.api_task_extra';
const DLQ = 'aws_sqs_queue.uploaded_dlq';
const AUDIT = 'aws_sqs_queue.audit';

function withSecondPolicy(facts) {
  const first = facts.relations.find((r) => r.type === 'grant' && r.from === 'aws_iam_role.api_task' && r.to === 'aws_s3_bucket.uploads');
  const extra = { ...first, id: first.id.replace(/@.*/, `@${SECOND_POLICY}`), detail: { ...first.detail, actions: ['s3:DeleteObject'], operations: { 's3:DeleteObject': 'write' } }, evidence: [{ text: 'インラインポリシー', address: SECOND_POLICY }] };
  return { ...facts, relations: [...facts.relations, extra] };
}

function changed(before) {
  const dlq = before.resources.find((r) => r.id === DLQ);
  const audit = { ...dlq, id: AUDIT, name: 'audit', displayName: 'photo-share-audit', summary: '保持 14日' };
  const relations = before.relations
    .filter((r) => !(r.type === 'grant' && r.from === 'aws_iam_role.api_task' && r.to === 'aws_s3_bucket.thumbnails'))
    .filter((r) => r.from !== DLQ && r.to !== DLQ)
    .map((r) => (r.detail.rule === 'aws_vpc_security_group_ingress_rule.api_from_alb' ? { ...r, detail: { ...r.detail, ports: { protocol: 'tcp', from: 9090, to: 9090 } } } : r));
  const flow = { id: `flow:aws_lambda_function.thumbnail->${AUDIT}@aws_lambda_function.thumbnail`, type: 'flow', from: 'aws_lambda_function.thumbnail', to: AUDIT, basis: 'declared', detail: { label: '監査ログ' }, evidence: [{ address: 'aws_lambda_function.thumbnail' }] };
  return { ...before, resources: [...before.resources.filter((r) => r.id !== DLQ), audit], relations: [...relations, flow] };
}

function rerouted(before, change) {
  return { ...before, relations: before.relations.map(change).filter(Boolean) };
}

async function drawn(model, view, { diffOff = false } = {}) {
  const viewer = await openViewer(model, { hash: `view=${view}`, width: 2400, height: 1400 });
  if (diffOff) await press(viewer.page, 'd');
  const shape = { nodes: await nodeIds(viewer.page), edges: (await edgesOf(viewer.page)).map((e) => `${e.source} → ${e.target} ${e.label ?? ''}`).sort() };
  await viewer.close();
  return shape;
}

async function assertDiffOffMatchesAfter(before, after, findings = []) {
  const diffModel = deriveDiffModel(before, after, findings, []);
  const afterModel = deriveModel(after, findings);
  for (const view of GRAPH_VIEWS) assert.deepEqual(await drawn(diffModel, view, { diffOff: true }), await drawn(afterModel, view), view);
}

test('差分を切った図は、後の時点だけから作った図と同じ（許可が 2 つのポリシーにあり片方を消した場合も）', async () => {
  const finding = { rule: 'broad-permission', severity: 'warning', target: 'aws_iam_role.api_task', message: '無制限の権限', evidence: [] };
  await assertDiffOffMatchesAfter(withSecondPolicy(infraFacts()), changed(infraFacts()), [finding]);
});

test('経路の関連付けを付け替えても外しても、差分を切った図は後の時点と同じ', async () => {
  const before = infraFacts();
  const appTable = before.relations.find((r) => r.type === 'route-table' && /app_/.test(r.from)).to;
  const isPublicRoute = (r) => r.type === 'route-table' && /public_/.test(r.from);
  await assertDiffOffMatchesAfter(before, rerouted(before, (r) => (isPublicRoute(r) ? { ...r, id: `${r.id}#app`, to: appTable } : r)));
  await assertDiffOffMatchesAfter(before, rerouted(before, (r) => (isPublicRoute(r) ? null : r)));
});
