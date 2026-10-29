import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridLayout, stageOf } from './gridLayout.js';
import { NODE_BOX, GROUP_PADDING } from './cyStyle.js';

const n = (id, type, parent, extra = {}) => ({ group: 'nodes', data: { id, type, parent, category: extra.category ?? 'compute', role: extra.role ?? 'leaf' } });
const group = (id, type, parent, category = 'group') => n(id, type, parent, { role: 'group', category });
const flow = (source, target) => ({ group: 'edges', data: { id: `${source}->${target}`, source, target }, classes: 'flow layer-data' });

// Region の中に VPC の外の CloudFront・SQS・Lambda ×2（サービスの枠）・DynamoDB、
// VPC の public に ALB、private(app) に Lambda と ECS、private(data) に RDS
function elements() {
  return [
    n('internet', 'internet', undefined, { category: 'external' }),
    group('region', 'region'),
    n('cf', 'aws_cloudfront_distribution', 'region', { category: 'network' }),
    n('queue', 'aws_sqs_queue', 'region', { category: 'messaging' }),
    group('svc:region:aws_lambda_function', 'aws_lambda_function', 'region', 'compute'),
    n('fn-a', 'aws_lambda_function', 'svc:region:aws_lambda_function'),
    n('fn-b', 'aws_lambda_function', 'svc:region:aws_lambda_function'),
    n('table', 'aws_dynamodb_table', 'region', { category: 'database' }),
    group('vpc', 'aws_vpc', 'region', 'network'),
    group('tier:public', 'public-subnet', 'vpc'),
    group('tier:app', 'private-subnet', 'vpc'),
    group('tier:data', 'private-subnet', 'vpc'),
    n('alb', 'aws_lb.application', 'tier:public', { category: 'network' }),
    n('fn-vpc', 'aws_lambda_function', 'tier:app'),
    n('svc', 'aws_ecs_service', 'tier:app'),
    n('db', 'aws_db_instance', 'tier:data', { category: 'database' }),
    flow('queue', 'fn-a'),
  ];
}

// Cytoscape と同じ考え方で、葉の箱（アイコン + キャプション）と枠の箱（中身 + 余白）を求める
const CELL = { w: NODE_BOX.captionWidth, h: NODE_BOX.icon + 60 };
function boxes(els, pos) {
  const nodes = els.filter((e) => e.group === 'nodes').map((e) => e.data);
  const childrenOf = Map.groupBy(nodes.filter((d) => d.parent), (d) => d.parent);
  const box = (id) => {
    if (!childrenOf.has(id)) {
      const p = pos[id];
      return { x1: p.x - CELL.w / 2, x2: p.x + CELL.w / 2, y1: p.y - NODE_BOX.icon / 2, y2: p.y - NODE_BOX.icon / 2 + CELL.h };
    }
    const bs = childrenOf.get(id).map((c) => box(c.id));
    return {
      x1: Math.min(...bs.map((b) => b.x1)) - GROUP_PADDING,
      x2: Math.max(...bs.map((b) => b.x2)) + GROUP_PADDING,
      y1: Math.min(...bs.map((b) => b.y1)) - GROUP_PADDING,
      y2: Math.max(...bs.map((b) => b.y2)) + GROUP_PADDING,
    };
  };
  return { box, childrenOf };
}
const intersects = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/** 兄弟（同じ親を持つ枠・葉）どうしの箱の重なり */
function siblingOverlaps(els, pos) {
  const { box, childrenOf } = boxes(els, pos);
  return [...childrenOf.values()].flatMap((kids) =>
    kids.flatMap((a, i) => kids.slice(i + 1).filter((b) => intersects(box(a.id), box(b.id))).map((b) => `${a.id}/${b.id}`)),
  );
}

test('stageOf は種類の表で段を決め、表に無い種類はカテゴリで決める', () => {
  assert.equal(stageOf('aws_wafv2_web_acl', 'security'), 'entry');
  assert.equal(stageOf('aws_kinesis_stream', 'messaging'), 'trigger');
  assert.equal(stageOf('aws_codepipeline', 'compute'), 'support');
  assert.equal(stageOf('aws_lb.application', 'network'), 'entry');
  assert.equal(stageOf('aws_something_new', 'database'), 'storage');
  assert.equal(stageOf('aws_unknown', undefined), 'support');
});

test('行 = 分類。VPC の中でも外でも、同じ分類は同じ高さ（入口 < 起動・連携 < 処理 < 保存）', () => {
  const pos = gridLayout(elements());
  assert.equal(pos.cf.y, pos.alb.y, '入口: CloudFront と ALB');
  assert.equal(pos['fn-a'].y, pos['fn-vpc'].y, '処理: VPC の外の Lambda と VPC の中の Lambda');
  assert.equal(pos.table.y, pos.db.y, '保存: DynamoDB と RDS');
  assert.ok(pos.cf.y < pos.queue.y && pos.queue.y < pos['fn-a'].y && pos['fn-a'].y < pos.table.y);
  assert.ok(Object.entries(pos).every(([id, p]) => id === 'internet' || pos.internet.y < p.y), 'インターネットは一番上');
});

test('枠はブロック: 兄弟の枠どうしは重ならず、使う行が重ならない枠（public と private）は同じ x に縦に積む', () => {
  const els = elements();
  const pos = gridLayout(els);
  assert.deepEqual(siblingOverlaps(els, pos), []);
  const { box } = boxes(els, pos);
  assert.equal(box('tier:public').x1, box('tier:app').x1);
  assert.equal(box('tier:app').x1, box('tier:data').x1);
  // VPC の外は左、VPC は右
  assert.ok(box('svc:region:aws_lambda_function').x2 <= box('vpc').x1);
});

test('サービスの枠の中は格子に並べ、葉どうしは重ならない', () => {
  const pos = gridLayout(elements());
  assert.equal(pos['fn-a'].y, pos['fn-b'].y);
  const ids = Object.keys(pos);
  const overlaps = ids.flatMap((a, i) => ids.slice(i + 1).filter((b) => Math.abs(pos[a].x - pos[b].x) < CELL.w && Math.abs(pos[a].y - pos[b].y) < CELL.h).map((b) => `${a}/${b}`));
  assert.deepEqual(overlaps, []);
  // 枠（中身を持つノード）には座標を付けない（Cytoscape が中身から大きさを決める）
  assert.equal(pos['svc:region:aws_lambda_function'], undefined);
  assert.equal(pos.vpc, undefined);
});

test('処理と保存が同居するサブネットは 2 行にまたがり、ほかの枠と重ならない', () => {
  const els = [
    group('region', 'region'),
    group('vpc', 'aws_vpc', 'region', 'network'),
    group('tier:public', 'public-subnet', 'vpc'),
    group('tier:private', 'private-subnet', 'vpc'),
    n('nat', 'aws_nat_gateway', 'tier:public', { category: 'network' }),
    n('svc', 'aws_ecs_service', 'tier:private'),
    n('db', 'aws_db_instance', 'tier:private', { category: 'database' }),
    n('table', 'aws_dynamodb_table', 'region', { category: 'database' }),
  ];
  const pos = gridLayout(els);
  assert.ok(pos.svc.y < pos.db.y);
  assert.equal(pos.db.y, pos.table.y);
  assert.deepEqual(siblingOverlaps(els, pos), []);
});

test('VPC が 2 つでも、同じ規則で横に並び重ならない', () => {
  const vpc = (k) => [
    group(`vpc${k}`, 'aws_vpc', 'region', 'network'),
    group(`tier:${k}`, 'private-subnet', `vpc${k}`),
    n(`svc${k}`, 'aws_ecs_service', `tier:${k}`),
    n(`db${k}`, 'aws_db_instance', `tier:${k}`, { category: 'database' }),
  ];
  const els = [group('region', 'region'), ...vpc(1), ...vpc(2), n('table', 'aws_dynamodb_table', 'region', { category: 'database' })];
  const pos = gridLayout(els);
  assert.equal(pos.svc1.y, pos.svc2.y);
  assert.deepEqual(siblingOverlaps(els, pos), []);
});

test('行と行の間は、閉じる枠と開く枠の余白ぶん空ける（上下の行の枠が重ならない）', () => {
  const els = elements();
  const pos = gridLayout(els);
  const { box } = boxes(els, pos);
  assert.ok(!intersects(box('tier:app'), box('tier:data')));
  assert.ok(!intersects(box('tier:public'), box('tier:app')));
  assert.ok(box('svc:region:aws_lambda_function').y2 <= pos.table.y - NODE_BOX.icon / 2);
});

test('同じ行の中は、依存の上流から左に並べる（CodePipeline → CodeBuild → ECR）', () => {
  const els = [
    group('region', 'region'),
    // モデルの並び順は ECR, CodePipeline, CodeBuild（流れとは逆）
    n('ecr', 'aws_ecr_repository', 'region'),
    n('pipeline', 'aws_codepipeline', 'region'),
    n('build', 'aws_codebuild_project', 'region'),
    flow('pipeline', 'build'),
    flow('build', 'ecr'),
  ];
  const pos = gridLayout(els);
  assert.equal(pos.pipeline.y, pos.ecr.y);
  assert.ok(pos.pipeline.x < pos.build.x && pos.build.x < pos.ecr.x);
});

test('配管（VPC エンドポイント）がサービスの枠に入っていても、サブネットの中身の行に置く', () => {
  const els = [
    group('region', 'region'),
    group('vpc', 'aws_vpc', 'region', 'network'),
    group('tier:public', 'public-subnet', 'vpc'),
    group('tier:app', 'private-subnet', 'vpc'),
    n('alb', 'aws_lb.application', 'tier:public', { category: 'network' }),
    n('svc', 'aws_ecs_service', 'tier:app'),
    group('svc:app:aws_vpc_endpoint', 'aws_vpc_endpoint', 'tier:app', 'network'),
    n('ep-1', 'aws_vpc_endpoint', 'svc:app:aws_vpc_endpoint', { category: 'network' }),
    n('ep-2', 'aws_vpc_endpoint', 'svc:app:aws_vpc_endpoint', { category: 'network' }),
  ];
  const pos = gridLayout(els);
  assert.equal(pos['ep-1'].y, pos.svc.y);
  assert.ok(pos.alb.y < pos.svc.y);
  assert.deepEqual(siblingOverlaps(els, pos), []);
});

test('行の中の並び順は、つながっている相手の位置に寄せる（交差しない順に並ぶ）', () => {
  // 入口の行に a1, a2、処理の行に b1, b2。a1 → b2、a2 → b1 とつながっている
  const els = [
    group('region', 'region'),
    n('a1', 'aws_cloudfront_distribution', 'region', { category: 'network' }),
    n('a2', 'aws_apigatewayv2_api', 'region', { category: 'network' }),
    n('b1', 'aws_lambda_function', 'region'),
    n('b2', 'aws_ecs_service', 'region'),
    flow('a1', 'b2'),
    flow('a2', 'b1'),
  ];
  const pos = gridLayout(els);
  const order = (x, y) => Math.sign(pos[x].x - pos[y].x);
  assert.equal(order('a1', 'a2'), order('b2', 'b1'), JSON.stringify(pos));
});
