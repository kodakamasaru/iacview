import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectView, visibleOwner, viewsContaining } from './graph.js';

const model = JSON.parse(readFileSync(new URL('../public/model.json', import.meta.url), 'utf8'));
const ids = (els, group) => els.filter((e) => e.group === group).map((e) => e.data.id);

test('visibleOwner は一番外側の折りたたまれた祖先を返す', () => {
  const parents = { leaf: 'tier', tier: 'vpc' };
  assert.equal(visibleOwner('leaf', parents, new Set()), 'leaf');
  assert.equal(visibleOwner('leaf', parents, new Set(['tier'])), 'tier');
  assert.equal(visibleOwner('leaf', parents, new Set(['tier', 'vpc'])), 'vpc');
});

test('projectView は折りたたむとグループの中身を隠し、エッジをグループに付け替える', () => {
  const tier = 'tier:aws_vpc.main:app';
  const els = projectView(model, 'network', new Set([tier]));
  const nodes = ids(els, 'nodes');
  assert.ok(nodes.includes(tier));
  assert.ok(!nodes.includes('aws_ecs_service.api'));
  const edges = els.filter((e) => e.group === 'edges').map((e) => `${e.data.source}->${e.data.target}`);
  assert.ok(edges.includes(`aws_lb.public->${tier}`));
  assert.ok(edges.includes(`${tier}->aws_db_instance.main`));
});

test('projectView は VPC ごと折りたたむと、中のエッジ同士の自己ループを出さない', () => {
  const els = projectView(model, 'network', new Set(['aws_vpc.main']));
  const loops = els.filter((e) => e.group === 'edges' && e.data.source === e.data.target);
  assert.deepEqual(loops, []);
  assert.ok(ids(els, 'edges').some((id) => id.includes('aws_vpc.main->internet') || id.includes('internet->aws_vpc.main')));
});

test('projectView は推定エッジに inferred クラスを付け、事実の線には付けない', () => {
  const edges = edgeEls(projectView(pairModel(), 'unified', new Set(), { focus: 'fn' }));
  assert.match(edges.find((e) => e.data.edgeIds.includes('w')).classes, /\binferred\b/);
  assert.match(edges.find((e) => e.data.edgeIds.includes('q')).classes, /\bexplicit\b/);
});

test('viewsContaining はノードが出てくる視点を返す', () => {
  assert.deepEqual(viewsContaining(model, 'aws_ecs_service.api'), ['network', 'permission', 'data', 'unified']);
  // 統合ビューはロールを箱にしない
  assert.deepEqual(viewsContaining(model, 'aws_iam_role.api_task'), ['permission']);
});

// ---------- 往復の線と、選んだノードの線 ----------

function pairModel() {
  const node = (id) => ({ id, type: 'aws_lambda_function', kind: 'Lambda', name: id, category: 'compute' });
  const edge = (id, source, target, label, extra = {}) => ({ id, source, target, label, kind: 'flow', layer: 'data', ...extra });
  return {
    nodes: [node('fn'), node('table'), node('queue')],
    views: {
      unified: {
        nodes: ['fn', 'table', 'queue'],
        parents: {},
        edges: [edge('w', 'fn', 'table', 'dynamodb:PutItem', { inferred: true }), edge('r', 'table', 'fn', 'dynamodb:GetItem', { inferred: true }), edge('q', 'queue', 'fn', 'poll')],
      },
    },
  };
}

const edgeEls = (els) => els.filter((e) => e.group === 'edges');

test('projectView は往復の線を両向きの矢印の1本にまとめ、まとめた線にはラベルを付けない', () => {
  const edges = edgeEls(projectView(pairModel(), 'unified'));
  const pair = edges.filter((e) => [e.data.source, e.data.target].sort().join() === 'fn,table');
  assert.equal(pair.length, 1);
  assert.match(pair[0].classes, /bidirectional/);
  assert.deepEqual([...pair[0].data.edgeIds].sort(), ['r', 'w']);
  assert.equal(pair[0].data.label, '');
  // 1本だけの線はラベルを残す
  assert.equal(edges.find((e) => e.data.source === 'queue').data.label, 'poll');
});

test('projectView は選んだノードにつながる往復の線だけ、向きごとに分けて出す', () => {
  const edges = edgeEls(projectView(pairModel(), 'unified', new Set(), { focus: 'fn' }));
  const pair = edges.filter((e) => [e.data.source, e.data.target].sort().join() === 'fn,table');
  assert.equal(pair.length, 2);
  assert.deepEqual(pair.map((e) => e.data.label).sort(), ['dynamodb:GetItem', 'dynamodb:PutItem']);
});

// ---------- 差分モード ----------

function diffModel() {
  const node = (id, diff) => ({ id, type: 'aws_lambda_function', kind: 'Lambda', name: id, category: 'compute', diff });
  const edge = (id, source, target, label, diff, extra = {}) => ({ id, source, target, label, kind: 'flow', layer: 'data', diff, ...extra });
  return {
    nodes: [node('fn', 'changed'), node('table', 'unchanged'), node('queue', 'removed'), node('topic', 'added')],
    views: {
      unified: {
        nodes: ['fn', 'table', 'queue', 'topic'],
        parents: {},
        edges: [
          edge('w', 'fn', 'table', 'tcp/9090', 'changed', { before: { label: 'tcp/8080' } }),
          edge('r', 'table', 'fn', 'dynamodb:GetItem', 'unchanged'),
          edge('q', 'queue', 'fn', 'poll', 'removed'),
          edge('p', 'fn', 'topic', 'sns:Publish', 'added', { inferred: true }),
        ],
      },
    },
  };
}

const byIds = (edges, ...ids) => edges.find((e) => [...e.data.edgeIds].sort().join() === ids.sort().join());

test('差分モードでは、線とノードに状態のクラスを付け、ラベルに + / − / 前 → 後 を出す', () => {
  const els = projectView(diffModel(), 'unified', new Set(), { focus: 'fn', diff: true });
  const edges = edgeEls(els);
  assert.match(byIds(edges, 'w').classes, /diff-changed/);
  assert.equal(byIds(edges, 'w').data.label, 'tcp/8080 → tcp/9090');
  assert.equal(byIds(edges, 'q').data.label, '− poll');
  assert.match(byIds(edges, 'p').classes, /diff-added/);
  // 線種（推定）は差分モードでもそのまま
  assert.match(byIds(edges, 'p').classes, /inferred/);
  assert.equal(byIds(edges, 'p').data.label, '+ sns:Publish');
  const nodeClasses = Object.fromEntries(els.filter((e) => e.group === 'nodes').map((e) => [e.data.id, e.classes]));
  assert.match(nodeClasses.queue, /diff-removed/);
  assert.match(nodeClasses.topic, /diff-added/);
});

test('状態の違う線を1本にまとめたら変更として扱う。差分モードでなければラベルもクラスも付けない', () => {
  const merged = byIds(edgeEls(projectView(diffModel(), 'unified', new Set(), { diff: true })), 'w', 'r');
  assert.match(merged.classes, /diff-changed/);
  const plain = edgeEls(projectView(diffModel(), 'unified', new Set(), { focus: 'fn' }));
  assert.equal(byIds(plain, 'q').data.label, 'poll');
  assert.doesNotMatch(byIds(plain, 'q').classes, /diff-/);
});

test('差分モードで、開いている枠には印を付けない。畳んだ枠は中身の状態をまとめる', () => {
  const m = diffModel();
  const framed = {
    ...m,
    nodes: [...m.nodes, { id: 'svc', type: 'aws_sqs_queue', kind: 'SQS', name: '2 個', category: 'messaging', diff: 'removed' }],
    views: { unified: { ...m.views.unified, nodes: [...m.views.unified.nodes, 'svc'], parents: { queue: 'svc', table: 'svc' } } },
  };
  const classOf = (els, id) => els.find((e) => e.group === 'nodes' && e.data.id === id).classes;
  assert.doesNotMatch(classOf(projectView(framed, 'unified', new Set(), { diff: true }), 'svc'), /diff-/);
  // 中身: queue = 削除、table = 変更なし → 畳んだ枠は「変更」
  assert.match(classOf(projectView(framed, 'unified', new Set(['svc']), { diff: true }), 'svc'), /diff-changed/);
});

test('データの流れの線に含まれる線（coveredBy）には covered を付ける。まとめた線は、全部が含まれるときだけ', () => {
  const m = pairModel();
  const withCovered = {
    ...m,
    views: {
      unified: {
        ...m.views.unified,
        edges: [
          ...m.views.unified.edges,
          { id: 'perm', source: 'fn', target: 'table', label: 'dynamodb:PutItem', kind: 'allow', layer: 'permission', coveredBy: ['w'] },
          { id: 'sg1', source: 'fn', target: 'queue', label: 'tcp/443', kind: 'sg', layer: 'network', coveredBy: ['x'] },
          { id: 'sg2', source: 'queue', target: 'fn', label: 'tcp/80', kind: 'sg', layer: 'network' },
        ],
      },
    },
  };
  const edges = edgeEls(projectView(withCovered, 'unified'));
  assert.match(byIds(edges, 'perm').classes, /\bcovered\b/);
  assert.doesNotMatch(byIds(edges, 'sg1', 'sg2').classes, /\bcovered\b/);
});

const findingsModel = {
  nodes: [
    { id: 'region', type: 'region', kind: 'Region', name: 'r', category: 'group' },
    { id: 'svc', type: 'aws_lambda_function', kind: 'Lambda', name: 'Lambda', category: 'compute' },
    { id: 'a', type: 'aws_lambda_function', kind: 'Lambda', name: 'a', category: 'compute' },
    { id: 'b', type: 'aws_lambda_function', kind: 'Lambda', name: 'b', category: 'compute' },
  ],
  findings: [
    { severity: 'warning', target: 'a' },
    { severity: 'error', target: 'b' },
    { severity: 'warning', target: 'b' },
  ],
  views: { unified: { nodes: ['region', 'svc', 'a', 'b'], parents: { svc: 'region', a: 'svc', b: 'svc' }, edges: [] } },
};
const dataOf = (els, id) => els.find((e) => e.data.id === id).data;

test('ノードには、自分への指摘の件数を error と warning に分けて付ける', () => {
  const els = projectView(findingsModel, 'unified');
  assert.deepEqual([dataOf(els, 'a').errors, dataOf(els, 'a').warnings], [0, 1]);
  assert.deepEqual([dataOf(els, 'b').errors, dataOf(els, 'b').warnings], [1, 1]);
});

test('畳んだ枠には、中のノードへの指摘の件数をまとめて付ける。開いた枠には付けない', () => {
  const closed = projectView(findingsModel, 'unified', new Set(['svc']));
  assert.deepEqual([dataOf(closed, 'svc').errors, dataOf(closed, 'svc').warnings], [1, 2]);
  assert.equal(dataOf(projectView(findingsModel, 'unified'), 'svc').errors, undefined);
});

test('評価しなかったモデルには、指摘の件数は 0 になる', () => {
  const { findings, ...withoutFindings } = findingsModel;
  assert.equal(dataOf(projectView(withoutFindings, 'unified'), 'a').errors, 0);
});
