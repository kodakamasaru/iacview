import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runsAsNeighbors, connectionRows, connectionView, edgeSummary, edgesBetween, orderByOrigin, ownersOf, projectView, rangeOf, selectableOn, withinRange, visibleOwner, viewsContaining } from './graph.js';
import { cyStyle } from './cyStyle.js';
import { LAYERS, VIEWS, VIEW_NAMES } from './views.js';
import { extractFacts } from '../../model/extract/facts.mjs';
import { readStack } from '../../model/extract/iac/load.mjs';
import { deriveModel } from '../../model/derive/model.mjs';

const model = JSON.parse(readFileSync(new URL('../public/model.json', import.meta.url), 'utf8'));
const ids = (els, group) => els.filter((e) => e.group === group).map((e) => e.data.id);

test('connectionRows は同じ相手への線を 1 行に、同じラベルの線を 1 つにまとめる', () => {
  const edge = (id, target, label, layer) => ({ id, source: 'a', target, label, layer });
  const views = { v: { edges: [edge('1', 'db', 'tcp/5432', 'network'), edge('2', 'db', 'tcp/5432', 'data'), edge('3', 'db', 'rds:Connect', 'iam'), edge('4', 's3', 's3:GetObject', 'iam')] } };
  const { incoming, outgoing } = connectionRows({ views }, 'v', 'a');
  assert.deepEqual(incoming, []);
  assert.deepEqual(outgoing.map((r) => r.other), ['db', 's3']);
  assert.deepEqual(outgoing[0].labels.map((l) => [l.label, l.edges.map((e) => e.layer)]), [['tcp/5432', ['network', 'data']], ['rds:Connect', ['iam']]]);
});

test('edgesBetween は選んだ線を先頭に、同じ 2 点を結ぶ線を集める', () => {
  const edge = (id, source, target) => ({ id, source, target });
  const views = { v: { edges: [edge('net', 'a', 'b'), edge('dep', 'a', 'b'), edge('back', 'b', 'a'), edge('other', 'a', 'c')] } };
  assert.deepEqual(edgesBetween({ views }, 'v', ['dep']).map((e) => e.id), ['dep', 'net', 'back']);
  assert.deepEqual(edgesBetween({ views }, 'v', ['none']), []);
});

test('edgeSummary は同じ中身の線を 1 行に、同じリソースの根拠を 1 つにまとめる', () => {
  const rule = { text: 'SG ルール tcp/5432', address: 'rule' };
  const edges = [
    { source: 'a', target: 'b', label: 'tcp/5432', layer: 'data', evidence: [{ text: '参照', address: 'task' }, rule] },
    { source: 'a', target: 'b', label: 'tcp/5432', layer: 'network', evidence: [rule] },
    { source: 'b', target: 'a', label: 'tcp/5432', layer: 'network', evidence: [rule] },
  ];
  const { lines, evidence } = edgeSummary(edges);
  assert.deepEqual(lines.map((l) => [l.label, l.reversed, l.edges.length]), [['tcp/5432', false, 2], ['tcp/5432', true, 1]]);
  assert.deepEqual(evidence.map((ev) => ev.address), ['task', 'rule']);
});

test('edgeSummary は図でまとめた線の相手を行ごとに分ける', () => {
  const edges = [
    { source: 'api', target: 'uploads', label: 's3:PutObject', evidence: [] },
    { source: 'api', target: 'thumbnails', label: 's3:GetObject', evidence: [] },
  ];
  const { sources, targets, lines } = edgeSummary(edges);
  assert.deepEqual([sources, targets], [['api'], ['uploads', 'thumbnails']]);
  assert.deepEqual(lines.map((l) => [l.other, l.label]), [['uploads', 's3:PutObject'], ['thumbnails', 's3:GetObject']]);
});

test('ownersOf はリソースだけで持ち主を決める', () => {
  const m = {
    nodes: [{ id: 'svc', uses: ['task', 'sg'] }, { id: 'db' }, { id: 'role' }],
    configs: { task: { refs: ['db', 'role'] }, sg: { refs: [] }, rule: { refs: ['sg'] }, policy: { refs: ['role', 'doc'] }, doc: { refs: [] } },
    views: { unified: { nodes: ['svc', 'db'] }, permission: { nodes: ['svc', 'role'], edges: [{ kind: 'runs-as', source: 'svc', target: 'role' }] } },
  };
  assert.deepEqual(ownersOf(m, 'task'), ['svc']);
  assert.deepEqual(ownersOf(m, 'rule'), ['svc']);
  assert.deepEqual(ownersOf(m, 'policy'), ['role']);
  assert.deepEqual(ownersOf(m, 'doc'), ['role']);
  assert.deepEqual(ownersOf(m, 'role'), ['svc']);
  assert.deepEqual(runsAsNeighbors(m, 'svc'), ['role']);
});

test('selectableOn は今の視点に出ているものを、自分 → 持ち主 → 持ち主の持ち主の順に探す', () => {
  const m = {
    nodes: [{ id: 'svc', uses: ['task'] }, { id: 'role' }],
    configs: { task: { refs: [] }, policy: { refs: ['role'] } },
    views: { unified: { nodes: ['svc'] }, permission: { nodes: ['svc', 'role'], edges: [{ kind: 'runs-as', source: 'svc', target: 'role' }] } },
  };
  assert.deepEqual(selectableOn(m, 'unified', 'svc'), ['svc']);
  assert.deepEqual(selectableOn(m, 'unified', 'task'), ['svc']);
  assert.deepEqual(selectableOn(m, 'unified', 'role'), ['svc']);
  assert.deepEqual(selectableOn(m, 'unified', 'policy'), ['svc']);
  assert.deepEqual(selectableOn(m, 'permission', 'policy'), ['role']);
  assert.deepEqual(selectableOn(m, 'unified', 'none'), []);
});

test('connectionView は今の視点に無いノードの線を、出ている視点から取る', () => {
  const line = { source: 'svc', target: 'role' };
  const m = { views: { index: { edges: [] }, unified: { edges: [] }, permission: { edges: [line] } } };
  assert.equal(connectionView(m, ['index', 'unified', 'permission'], 'unified', 'role'), 'permission');
  assert.equal(connectionView(m, ['index', 'unified', 'permission'], 'index', 'svc'), 'permission');
  assert.equal(connectionView(m, ['index', 'unified', 'permission'], 'index', 'other'), 'index');
});

test('図のノードには要約を出さず、枠の要約は出す', () => {
  const m = { nodes: [{ id: 'vpc', name: 'vpc', summary: '10.0.0.0/16' }, { id: 'db', name: 'db', summary: 'PK: id' }], views: { v: { nodes: ['vpc', 'db'], parents: { db: 'vpc' }, edges: [] } } };
  const data = Object.fromEntries(projectView(m, 'v').map((e) => [e.data.id, e.data]));
  assert.equal(data.db.summary, '');
  assert.equal(data.vpc.summary, '10.0.0.0/16');
});

test('orderByOrigin は起点の種類が同じ塊を隣り合わせる', () => {
  const node = (id, kind) => ({ group: 'nodes', data: { id, kind } });
  const edge = (source, target) => ({ group: 'edges', data: { id: `${source}-${target}`, source, target } });
  const els = [node('s1', 'Scheduler'), node('l1', 'Lambda'), node('a', 'API'), node('l2', 'Lambda'), node('s2', 'Scheduler'), node('l3', 'Lambda'), edge('s1', 'l1'), edge('a', 'l2'), edge('s2', 'l3')];
  const order = orderByOrigin(els).filter((e) => e.group === 'nodes').map((e) => e.data.id);
  assert.deepEqual(order.slice(0, 2).toSorted(), ['a', 'l2']);
  assert.ok(Math.abs(order.indexOf('s1') - order.indexOf('s2')) < 4 && order.indexOf('s1') >= 2 && order.indexOf('s2') >= 2);
});

test('rangeOf は上流と下流だけをたどり、横の枝や別の塊には広げない', () => {
  const edge = (source, target) => ({ id: `${source}-${target}`, source, target });
  const edges = [edge('a', 'b'), edge('b', 'c'), edge('x', 'b'), edge('b', 'd'), edge('p', 'q')];
  const { nodes, edges: lines } = rangeOf(edges, ['c']);
  assert.deepEqual(nodes.toSorted(), ['a', 'b', 'c', 'x']);
  assert.deepEqual(lines.toSorted(), ['a-b', 'b-c', 'x-b']);
});

test('withinRange は範囲の中のノードと線だけを残す', () => {
  const els = [
    { group: 'nodes', data: { id: 'a' } },
    { group: 'nodes', data: { id: 'b' } },
    { group: 'nodes', data: { id: 'c' } },
    { group: 'edges', data: { id: 'x', edgeIds: ['1'] } },
    { group: 'edges', data: { id: 'y', edgeIds: ['2'] } },
  ];
  assert.deepEqual(withinRange(els, { nodes: ['a', 'b'], edges: ['1'] }).map((e) => e.data.id), ['a', 'b', 'x']);
});

test('rangeOf は循環でも止まる', () => {
  const edges = [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'b', target: 'a' }];
  assert.deepEqual(rangeOf(edges, ['a']).nodes.toSorted(), ['a', 'b']);
});

test('visibleOwner は一番外側の折りたたまれた祖先を返す', () => {
  const parents = { leaf: 'tier', tier: 'vpc' };
  assert.equal(visibleOwner('leaf', parents, new Set()), 'leaf');
  assert.equal(visibleOwner('leaf', parents, new Set(['tier'])), 'tier');
  assert.equal(visibleOwner('leaf', parents, new Set(['tier', 'vpc'])), 'vpc');
});

test('projectView は折りたたむとグループの中身を隠し、エッジをグループに付け替える', () => {
  const tier = 'tier:aws_vpc.main:nat';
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
  assert.deepEqual(viewsContaining(model, 'aws_ecs_service.api'), ['index', 'network', 'permission', 'data', 'flow', 'deploy', 'unified']);
  // 統合ビューはロールを箱にしない
  assert.deepEqual(viewsContaining(model, 'aws_iam_role.api_task'), ['index', 'permission']);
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
  // 中身: queue = 削除、table = 変更なし → 変更なしは数えないので「削除」
  assert.match(classOf(projectView(framed, 'unified', new Set(['svc']), { diff: true }), 'svc'), /diff-removed/);
  // 中身: queue = 削除、topic = 追加 → 混ざるので「変更」
  const mixed = { ...framed, views: { unified: { ...framed.views.unified, parents: { queue: 'svc', topic: 'svc' } } } };
  assert.match(classOf(projectView(mixed, 'unified', new Set(['svc']), { diff: true }), 'svc'), /diff-changed/);
});

test('追加と変更なしの線をまとめた線は、追加として見せる（上部の線の件数と同じく、変更なしは数えない）', () => {
  const m = diffModel();
  const twin = { ...m, views: { unified: { ...m.views.unified, edges: [...m.views.unified.edges, { id: 'p2', source: 'fn', target: 'topic', label: 'sns:Publish', kind: 'flow', layer: 'data', diff: 'unchanged' }] } } };
  assert.match(byIds(edgeEls(projectView(twin, 'unified', new Set(), { diff: true })), 'p', 'p2').classes, /diff-added/);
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
          { id: 'sg1', source: 'fn', target: 'queue', label: 'tcp/443', kind: 'firewall', layer: 'network', coveredBy: ['x'] },
          { id: 'sg2', source: 'queue', target: 'fn', label: 'tcp/80', kind: 'firewall', layer: 'network' },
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

test('枠の種類はクラスになり、cyStyle の枠の選択子がすべて効く', () => {
  const nodes = [
    { id: 'acc', type: 'account', kind: 'Account', name: 'a', category: 'group' },
    { id: 'reg', type: 'region', kind: 'Region', name: 'r', category: 'group' },
    { id: 'net', type: 'net_type', role: 'network', kind: 'VPC', name: 'n', category: 'network' },
    { id: 'pub', type: 'public-subnet', kind: 'Public subnet', name: 'p', category: 'group' },
    { id: 'pri', type: 'private-subnet', kind: 'Private subnet', name: 'q', category: 'group' },
    { id: 'a', type: 'res_type', kind: 'A', name: 'a', category: 'compute' },
    { id: 'b', type: 'res_type', kind: 'A', name: 'b', category: 'compute' },
  ];
  const parents = { reg: 'acc', net: 'reg', pub: 'net', pri: 'net', a: 'pub', b: 'pri' };
  const view = { nodes: nodes.map((n) => n.id), parents, edges: [] };
  const els = projectView({ nodes, views: { v: view } }, 'v');
  const classes = els.map((e) => e.classes.split(' '));
  const tokens = { frame: {}, views: {}, diff: {} };
  const frameRules = cyStyle(tokens, 'v').map((s) => s.selector).filter((s) => s.startsWith('node.group.'));
  assert.equal(frameRules.length, 5);
  frameRules.forEach((selector) => {
    const wanted = selector.split('.').slice(1);
    assert.ok(classes.some((list) => wanted.every((c) => list.includes(c))), selector);
  });
  assert.doesNotMatch(els.find((e) => e.data.id === 'a').classes, /res_type/);
});

test('どの視点の線の種類にも画面の呼び方がある', () => {
  const { plan, sources, ...scanned } = readStack(new URL('../../model/fixtures/gcp/deep/plan.json', import.meta.url).pathname);
  const samples = [deriveModel(extractFacts(plan, sources, scanned)), model];
  samples.forEach((m) => {
    VIEW_NAMES.forEach((name) => {
      m.views[name].edges.forEach((e) => assert.ok(LAYERS[e.layer]?.label ?? VIEWS[name].kinds?.[e.kind], `${name}: ${e.kind}`));
    });
  });
  assert.ok(samples[0].views.permission.edges.some((e) => e.kind === 'preset'));
});
