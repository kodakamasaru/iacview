import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, contains, leafBoxes, openViewer, overlaps, press, renderedBoxes } from '../../../test/support/screens/viewer.mjs';
import { factsOf, factsOfPath, modelOf, planDocument } from '../../../test/support/inputs/input.mjs';
import { reference, toPlan } from '../../../iac/intermediate.mjs';

after(closeBrowser);

const center = (b) => ({ x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 });
const near = (a, b) => Math.abs(a - b) < 1;
const FRAME_PADDING = 34;

async function layoutOf(model) {
  const viewer = await openViewer(model, { hash: 'view=unified', width: 2400, height: 1400 });
  await press(viewer.page, ']');
  const frames = await renderedBoxes(viewer.page, 'node:parent');
  const leaves = await renderedBoxes(viewer.page, 'node:childless');
  const withCaptions = await leafBoxes(viewer.page);
  const parents = await viewer.page.evaluate(() => Object.fromEntries(window.__iacview.cy.nodes().map((n) => [n.id(), n.parent().id() ?? null])));
  const zoom = await viewer.page.evaluate(() => window.__iacview.cy.zoom());
  const labelled = await viewer.page.evaluate(() => Object.fromEntries(window.__iacview.cy.nodes(':childless').map((n) => [n.id(), n.renderedBoundingBox({ includeLabels: true })])));
  await viewer.close();
  return { frames, leaves, withCaptions, labelled, parents, zoom, y: (id) => center(leaves[id]).y, x: (id) => center(leaves[id]).x };
}

function siblingOverlaps({ frames, withCaptions, parents }) {
  const boxes = { ...withCaptions, ...frames };
  const siblings = Map.groupBy(Object.keys(boxes), (id) => parents[id]);
  return [...siblings.values()].flatMap((ids) => ids.flatMap((a, i) => ids.slice(i + 1).filter((b) => overlaps(boxes[a], boxes[b])).map((b) => `${a}/${b}`)));
}

const fixture = (path) => {
  const url = new URL(path, import.meta.url).pathname;
  return modelOf(factsOfPath(`${url}plan.json`, url));
};

let infra;
const infraLayout = () => {
  infra ??= layoutOf(fixture('../../../infra/'));
  return infra;
};

test('行 = 分類。VPC の中でも外でも同じ分類は同じ高さで、入口 < 起動・連携 < 処理 < 保存、インターネットは一番上', async () => {
  const layout = await infraLayout();
  const { y } = layout;
  assert.ok(near(y('aws_ecs_service.api'), y('aws_lambda_function.thumbnail')), '処理: VPC の中の ECS と外の Lambda');
  assert.ok(near(y('aws_db_instance.main'), y('aws_dynamodb_table.photos')), '保存: RDS と DynamoDB');
  assert.ok(near(y('aws_s3_bucket.uploads'), y('aws_dynamodb_table.photos')), '保存: サービスの枠の中の S3 も同じ行');
  assert.ok(y('aws_lb.public') < y('aws_sqs_queue.uploaded') && y('aws_sqs_queue.uploaded') < y('aws_lambda_function.thumbnail') && y('aws_lambda_function.thumbnail') < y('aws_dynamodb_table.photos'));
  assert.ok(Object.keys(layout.leaves).every((id) => id === 'internet' || y('internet') < y(id)));
});

test('枠はブロック: 兄弟どうし（枠もノードもキャプションも）重ならず、使う行が重ならないサブネットは縦に積み、子は親の枠の中に収まる', async () => {
  const layout = await infraLayout();
  const { frames, withCaptions, parents } = layout;
  assert.deepEqual(siblingOverlaps(layout), []);
  const tiers = Object.keys(frames).filter((id) => id.startsWith('tier:'));
  assert.equal(tiers.length, 3);
  const ordered = tiers.toSorted((a, b) => frames[a].y1 - frames[b].y1);
  ordered.slice(1).forEach((id, i) => assert.ok(frames[ordered[i]].y2 <= frames[id].y1, `${ordered[i]} と ${id} の行が重なる`));
  const escaped = Object.entries(parents).filter(([id, parent]) => parent && !contains(frames[parent], frames[id] ?? withCaptions[id]));
  assert.deepEqual(escaped, []);
  assert.ok(frames['svc:region:ap-northeast-1:aws_sqs_queue'].y2 <= layout.leaves['aws_lambda_function.thumbnail'].y1, '起動・連携の枠は、処理の行より上で閉じる');
});

test('処理と保存が同居するサブネットは 2 行にまたがり、ほかの枠と重ならない', async () => {
  const layout = await layoutOf(fixture('../../../clouds/aws/test/fixtures/services/'));
  const { y, parents } = layout;
  assert.equal(parents['aws_instance.app'], parents['aws_docdb_cluster.main']);
  assert.ok(y('aws_instance.app') < y('aws_docdb_cluster.main'));
  assert.ok(near(y('aws_docdb_cluster.main'), y('aws_ebs_volume.main')));
  assert.deepEqual(siblingOverlaps(layout), []);
});

const r = (type, name, values = {}, expressions = {}) => ({ type, name, values, expressions });
const ref = (address, attribute = 'id') => reference(`${address}.${attribute}`, address);
const vpc = (k) => [
  r('aws_vpc', `v${k}`, { cidr_block: `10.${k}.0.0/16` }),
  r('aws_subnet', `s${k}`, { cidr_block: `10.${k}.1.0/24` }, { vpc_id: ref(`aws_vpc.v${k}`) }),
  r('aws_instance', `app${k}`, {}, { subnet_id: ref(`aws_subnet.s${k}`) }),
  r('aws_db_subnet_group', `g${k}`, {}, { subnet_ids: ref(`aws_subnet.s${k}`) }),
  r('aws_db_instance', `db${k}`, { identifier: `db${k}` }, { db_subnet_group_name: ref(`aws_db_subnet_group.g${k}`, 'name') }),
  ...['s3', 'sqs'].map((service) => r('aws_vpc_endpoint', `${service}${k}`, { service_name: `com.amazonaws.ap-northeast-1.${service}`, vpc_endpoint_type: 'Interface' }, { vpc_id: ref(`aws_vpc.v${k}`), subnet_ids: ref(`aws_subnet.s${k}`) })),
];
const modelWith = (resources) => modelOf(factsOf(planDocument(toPlan({ resources }))));
const chainResources = () => [
  r('aws_cloudwatch_event_rule', 'tick', { name: 'tick', schedule_expression: 'rate(1 hour)' }),
  r('aws_cloudwatch_event_target', 'tick', {}, { rule: ref('aws_cloudwatch_event_rule.tick', 'name'), arn: ref('aws_sns_topic.news', 'arn') }),
  r('aws_sns_topic', 'news', { name: 'news' }),
  r('aws_sns_topic_subscription', 'news', { protocol: 'sqs' }, { topic_arn: ref('aws_sns_topic.news', 'arn'), endpoint: ref('aws_sqs_queue.inbox', 'arn') }),
  r('aws_sqs_queue', 'inbox', { name: 'inbox' }),
];
const chain = () => modelWith(chainResources());
const crossing = () =>
  modelWith([
    r('aws_sqs_queue', 'inbox', { name: 'inbox' }),
    r('aws_lambda_function', 'fn', { function_name: 'fn' }),
    r('aws_lambda_event_source_mapping', 'inbox', {}, { event_source_arn: ref('aws_sqs_queue.inbox', 'arn'), function_name: ref('aws_lambda_function.fn', 'arn') }),
    r('aws_batch_job_queue', 'jobs', { name: 'jobs' }, { compute_environment_order: [{ compute_environment: ref('aws_batch_compute_environment.env', 'arn') }] }),
    r('aws_batch_compute_environment', 'env', { name: 'env' }),
  ]);

test('VPC が 2 つでも同じ規則で横に並んで重ならず、サービスの枠に入った VPC エンドポイントはサブネットの中身の行に置く', async () => {
  const layout = await layoutOf(modelWith([...vpc(1), ...vpc(2)]));
  const { y, x, frames } = layout;
  assert.ok(near(y('aws_instance.app1'), y('aws_instance.app2')));
  assert.ok(frames['aws_vpc.v1'].x2 <= frames['aws_vpc.v2'].x1 || frames['aws_vpc.v2'].x2 <= frames['aws_vpc.v1'].x1);
  assert.ok(near(y('aws_vpc_endpoint.s31'), y('aws_instance.app1')));
  assert.ok(near(y('aws_vpc_endpoint.sqs1'), y('aws_vpc_endpoint.s31')) && x('aws_vpc_endpoint.s31') !== x('aws_vpc_endpoint.sqs1'));
  assert.deepEqual(siblingOverlaps(layout), []);
});

test('同じ行の中は、依存の上流から左に並べる（EventBridge → SNS → SQS）', async () => {
  const { x, y } = await layoutOf(chain());
  const ids = ['aws_cloudwatch_event_rule.tick', 'aws_sns_topic.news', 'aws_sqs_queue.inbox'];
  assert.ok(ids.every((id) => near(y(id), y(ids[0]))));
  assert.ok(x(ids[0]) < x(ids[1]) && x(ids[1]) < x(ids[2]));
});

test('ほかの行とのつながりがあっても、同じ行でつながる鎖は上流から左に並べる', async () => {
  const { x } = await layoutOf(
    modelWith([
      ...chainResources(),
      r('aws_lambda_function', 'fn', { function_name: 'fn' }),
      r('aws_lambda_event_source_mapping', 'inbox', {}, { event_source_arn: ref('aws_sqs_queue.inbox', 'arn'), function_name: ref('aws_lambda_function.fn', 'arn') }),
      r('aws_batch_job_queue', 'jobs', { name: 'jobs' }, { compute_environment_order: [{ compute_environment: ref('aws_batch_compute_environment.env', 'arn') }] }),
      r('aws_batch_compute_environment', 'env', { name: 'env' }),
    ]),
  );
  const ids = ['aws_cloudwatch_event_rule.tick', 'aws_sns_topic.news', 'aws_sqs_queue.inbox'];
  assert.ok(x(ids[0]) < x(ids[1]) && x(ids[1]) < x(ids[2]));
});

test('行の中の並び順は、つながる相手の並びに寄せる（線が交差しない順に並ぶ）', async () => {
  const { x, y } = await layoutOf(crossing());
  assert.ok(near(y('aws_batch_job_queue.jobs'), y('aws_sqs_queue.inbox')) && near(y('aws_lambda_function.fn'), y('aws_batch_compute_environment.env')));
  const order = (a, b) => Math.sign(x(a) - x(b));
  assert.equal(order('aws_sqs_queue.inbox', 'aws_batch_job_queue.jobs'), order('aws_lambda_function.fn', 'aws_batch_compute_environment.env'));
});

test('見出しで最小幅まで広がる枠も、左端は中身から余白の分だけ離れ、広がりは右に出る', async () => {
  const { frames, labelled, parents, zoom } = await infraLayout();
  const boxes = { ...labelled, ...frames };
  const padding = FRAME_PADDING * zoom;
  const widened = Object.keys(frames).filter((id) => {
    const children = Object.keys(boxes).filter((child) => parents[child] === id);
    return children.length && frames[id].x2 - frames[id].x1 > Math.max(...children.map((c) => boxes[c].x2)) - Math.min(...children.map((c) => boxes[c].x1)) + padding * 2 + 1;
  });
  assert.ok(widened.length > 0, '最小幅まで広がった枠がある');
  const shifted = widened.filter((id) => {
    const left = Math.min(...Object.keys(boxes).filter((child) => parents[child] === id).map((c) => boxes[c].x1));
    return Math.abs(frames[id].x1 - (left - padding)) > 2;
  });
  assert.deepEqual(shifted, []);
});
