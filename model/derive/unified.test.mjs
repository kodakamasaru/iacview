// 統合ビュー: 配置は1つ（NW の枠）、線はレイヤー（network / data / permission）として重ねる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUnifiedView } from './unified.mjs';

const REGION = 'region:ap-northeast-1';
const node = (id, type, extra = {}) => ({ id, type, kind: type, name: id, ...extra });
// 導出した線と同じ形（確度 basis と、根拠にした正本の関係 via を持つ）
const e = (kind, source, target, extra = {}) => {
  const id = `${kind}:${source}->${target}`;
  return { id, kind, source, target, label: kind, evidence: [{ text: kind, address: source }], basis: 'declared', inferred: false, via: [id], ...extra };
};

function fixture() {
  const nodes = [
    node(REGION, 'region'),
    node('vpc', 'aws_vpc'),
    node('tier:app', 'private-subnet'),
    node('fn', 'aws_lambda_function'),
    node('db', 'aws_db_instance'),
    node('bucket', 'aws_s3_bucket', { kind: 'S3', category: 'storage' }),
    node('api', 'aws_api_gateway_rest_api'),
    node('role', 'aws_iam_role', { role: 'identity' }),
    node('admin', 'aws_iam_role', { role: 'identity' }),
    node('managed:ReadOnlyAccess', 'preset'),
    node('internet', 'internet'),
    node('repo', 'aws_ecr_repository', { kind: 'ECR', category: 'compute' }),
    node('repo2', 'aws_ecr_repository', { kind: 'ECR', category: 'compute' }),
    node('topic', 'aws_sns_topic', { kind: 'SNS', category: 'messaging' }),
  ];
  const views = {
    network: {
      nodes: [REGION, 'vpc', 'tier:app', 'fn', 'db', 'internet'],
      parents: { vpc: REGION, 'tier:app': 'vpc', fn: 'tier:app', db: 'tier:app' },
      edges: [e('sg', 'fn', 'db', { label: 'tcp/5432' })],
    },
    permission: {
      nodes: ['fn', 'role', 'bucket', 'api', 'admin', 'managed:ReadOnlyAccess'],
      parents: {},
      edges: [
        e('runs-as', 'fn', 'role', { label: '実行ロール' }),
        e('allow', 'role', 'bucket', { label: 's3:PutObject', actions: ['s3:PutObject'] }),
        e('managed', 'admin', 'managed:ReadOnlyAccess'),
        e('resource-policy', 'api', 'fn', { label: 'lambda:InvokeFunction' }),
      ],
    },
    data: {
      nodes: ['internet', 'api', 'fn'],
      parents: {},
      edges: [e('flow', 'internet', 'api'), e('flow', 'api', 'fn')],
    },
  };
  return { nodes, views };
}

test('配置は NW の枠を使い、VPC の外のリソースは Region の枠に入れる', () => {
  const { nodes, views } = fixture();
  const u = buildUnifiedView(views, nodes, REGION);
  assert.equal(u.parents.fn, 'tier:app');
  assert.equal(u.parents.bucket, REGION);
  assert.equal(u.parents.api, REGION);
  assert.equal(u.parents.internet, undefined);
});

test('ロールと管理ポリシーはノードにせず、「使う側 → リソース」の権限の線に畳む', () => {
  const { nodes, views } = fixture();
  const u = buildUnifiedView(views, nodes, REGION);
  assert.ok(!u.nodes.includes('role'));
  assert.ok(!u.nodes.includes('admin'));
  assert.ok(!u.nodes.includes('managed:ReadOnlyAccess'));
  const perm = u.edges.find((x) => x.layer === 'permission' && x.source === 'fn' && x.target === 'bucket');
  assert.ok(perm, 'fn -> bucket の権限の線');
  assert.equal(perm.label, 's3:PutObject');
  // 根拠には「どのロールで」と「どのポリシーで」の両方を残す
  assert.deepEqual(perm.evidence.map((ev) => ev.text), ['runs-as', 'allow']);
  // リソースベースポリシー（API Gateway → Lambda）は権限のレイヤーにそのまま出す
  assert.ok(u.edges.some((x) => x.layer === 'permission' && x.source === 'api' && x.target === 'fn'));
});

test('線にはレイヤーが付き、ID は重複しない', () => {
  const { nodes, views } = fixture();
  const u = buildUnifiedView(views, nodes, REGION);
  assert.deepEqual([...new Set(u.edges.map((x) => x.layer))].sort(), ['data', 'network', 'permission']);
  assert.equal(new Set(u.edges.map((x) => x.id)).size, u.edges.length);
  // 線の両端はすべてノードに含まれる
  assert.ok(u.edges.every((x) => u.nodes.includes(x.source) && u.nodes.includes(x.target)));
});

test('VPC の外のリソースは、同じ種類が複数あれば種類（サービス）ごとの枠にまとめる。中身がすべて孤立していれば最初は畳む', () => {
  const { nodes, views } = fixture();
  const u = buildUnifiedView(views, nodes, REGION);
  const ecr = u.parents.repo;
  assert.ok(u.nodes.includes('repo') && u.nodes.includes(ecr));
  assert.equal(u.parents.repo2, ecr);
  assert.equal(u.parents[ecr], REGION);
  assert.deepEqual(u.collapsed, [ecr]);
  const frame = u.extraNodes.find((n) => n.id === ecr);
  assert.equal(frame.kind, 'ECR');
  assert.equal(frame.type, 'aws_ecr_repository');
  // 詳細パネルが読む欄を持つ（無いとパネルが落ちる）
  assert.deepEqual(frame.attrs, {});
  assert.deepEqual(frame.settings, []);
  // 1つしかない種類はそのまま Region に置く
  assert.equal(u.parents.topic, REGION);
});

test('線でつながっているリソースも、種類ごとの枠に入れる（畳まない）', () => {
  const { nodes, views } = fixture();
  const more = [...nodes, { id: 'bucket2', type: 'aws_s3_bucket', kind: 'S3', name: 'bucket2', category: 'storage' }];
  const u = buildUnifiedView(views, more, REGION);
  const s3 = u.parents.bucket;
  assert.notEqual(s3, REGION);
  assert.equal(u.parents.bucket2, s3);
  assert.ok(!u.collapsed.includes(s3));
});

// ---------- まとめ方（構造で固まる） ----------

function groupingFixture() {
  const R = REGION;
  const nodes = [
    node(R, 'region'), node('vpc', 'aws_vpc'), node('tier:app', 'private-subnet'),
    node('api', 'aws_lambda_function', { kind: 'Lambda', name: 'api' }),
    node('worker', 'aws_lambda_function', { kind: 'Lambda', name: 'worker' }),
    node('batch', 'aws_lambda_function', { kind: 'Lambda', name: 'batch' }),
    node('db', 'aws_db_instance', { kind: 'RDS', name: 'db' }),
    node('q', 'aws_sqs_queue', { kind: 'SQS', name: 'q' }),
    node('gw', 'aws_api_gateway_rest_api', { kind: 'API Gateway', name: 'gw' }),
    node('img', 'aws_s3_bucket', { kind: 'S3', name: 'img' }),
    node('thumb', 'aws_lambda_function', { kind: 'Lambda', name: 'thumb' }),
  ];
  const views = {
    network: {
      nodes: [R, 'vpc', 'tier:app', 'api', 'worker', 'batch', 'db'],
      parents: { vpc: R, 'tier:app': 'vpc', api: 'tier:app', worker: 'tier:app', batch: 'tier:app', db: 'tier:app' },
      edges: [],
    },
    permission: { nodes: [], parents: {}, edges: [] },
    data: {
      nodes: [],
      parents: {},
      edges: [e('flow', 'gw', 'api'), e('flow', 'api', 'q'), e('flow', 'q', 'worker'), e('flow', 'img', 'thumb')],
    },
  };
  const facets = {
    firewalls: { api: ['sg-app'], worker: ['sg-app'], batch: ['sg-batch'], db: ['sg-db'] },
    roles: { api: ['role-app'], worker: ['role-app'], batch: ['role-app'], thumb: ['role-thumb'] },
  };
  return { nodes, views, facets };
}

test('並び順: 置き場所とサービスの枠の中は、接続元 → SG → ロール → 名前 の順に並べる（枠は増やさない）', () => {
  const { nodes, views, facets } = groupingFixture();
  const u = buildUnifiedView(views, nodes, REGION, facets);
  // 枠はサービス（Lambda ×3 がサブネット層の中で1つの枠）だけ
  const lambdaFrame = u.parents.api;
  assert.equal(u.parents.worker, lambdaFrame);
  assert.equal(u.parents.batch, lambdaFrame);
  assert.ok(!Object.values(u.parents).some((p) => /^(sg|role|flow):/.test(p)));
  // gw → api → q → worker の塊の api・worker が先、塊の外の batch が後。同じ塊の中は SG・ロール・名前の順
  const order = u.nodes.filter((id) => ['api', 'worker', 'batch'].includes(id));
  assert.deepEqual(order, ['api', 'worker', 'batch']);
});

test('権限の線は「使う側 → ロール」と「ロール → 相手」の両方を根拠に持ち、確度は不確かなほうに合わせる', () => {
  const { nodes, views } = fixture();
  const estimated = {
    ...views,
    permission: {
      ...views.permission,
      edges: views.permission.edges.map((x) => (x.kind === 'allow' ? { ...x, basis: 'inferred', inferred: true } : x)),
    },
  };
  const perm = buildUnifiedView(estimated, nodes, REGION).edges.find((x) => x.id === 'perm:fn->bucket');
  assert.deepEqual(perm.via, ['runs-as:fn->role', 'allow:role->bucket']);
  assert.equal(perm.basis, 'inferred');
  assert.equal(perm.inferred, true);
});

test('データの流れの線が、同じ2点間の権限・ネットワークの線の根拠をすべて含むときは、その線に coveredBy を付ける', () => {
  const { nodes, views } = fixture();
  // fn → bucket の権限（runs-as + allow）を根拠に推定したデータの流れ（向きは逆でもよい）と、
  // fn → db の SG の線を根拠に推定したデータの流れ
  const inferred = (id, source, target, via) => e('flow', source, target, { id, basis: 'inferred', inferred: true, via });
  const withFlows = {
    ...views,
    data: {
      ...views.data,
      nodes: [...views.data.nodes, 'bucket', 'db'],
      edges: [
        ...views.data.edges,
        inferred('flow:bucket->fn', 'bucket', 'fn', ['runs-as:fn->role', 'allow:role->bucket', 'references:fn->bucket']),
        inferred('flow:fn->db', 'fn', 'db', ['references:fn->db', 'sg:fn->db']),
      ],
    },
  };
  const { edges } = buildUnifiedView(withFlows, nodes, REGION);
  const byId = (id) => edges.find((x) => x.id === id);
  assert.deepEqual(byId('perm:fn->bucket').coveredBy, ['flow:bucket->fn']);
  assert.deepEqual(byId('sg:fn->db').coveredBy, ['flow:fn->db']);
  // 根拠が一部しか重ならない線や、データの流れの線そのものには付けない
  assert.equal(byId('resource-policy:api->fn')?.coveredBy ?? byId('rp:api->fn')?.coveredBy, undefined);
  assert.ok(edges.filter((x) => x.layer === 'data').every((x) => x.coveredBy === undefined));
});

test('通信許可の線は、同じ向きの流れが使うポートとちょうど同じときだけ含める。食い違い・許可が広い・逆向きは両方描く', () => {
  const { nodes, views } = fixture();
  const ports = { 'sg:fn->db': { protocol: 'tcp', from: 5432, to: 5432 } };
  const coverage = (flowPorts, { source = 'fn', target = 'db', allowed = ports['sg:fn->db'] } = {}) => {
    const flow = e('flow', source, target, { id: 'tg', via: ['tg'] });
    const withFlow = { ...views, data: { ...views.data, nodes: [...views.data.nodes, 'db'], edges: [...views.data.edges, flow] } };
    const portsOf = (id) => ({ 'sg:fn->db': allowed, tg: flowPorts })[id];
    const { edges } = buildUnifiedView(withFlow, nodes, REGION, { portsOf });
    return { allow: edges.find((x) => x.id === 'sg:fn->db'), flow: edges.find((x) => x.id === 'tg') };
  };
  const same = coverage({ protocol: 'tcp', from: 5432, to: 5432 });
  assert.deepEqual(same.allow.coveredBy, ['tg']);
  assert.ok(same.flow.evidence.some((x) => x.text === 'sg'));
  assert.equal(coverage({ protocol: 'tcp', from: 3306, to: 3306 }).allow.coveredBy, undefined);
  assert.equal(coverage({ protocol: 'tcp', from: 5432, to: 5432 }, { allowed: { protocol: 'tcp', from: 0, to: 65535 } }).allow.coveredBy, undefined);
  assert.equal(coverage({ protocol: 'tcp', from: 5432, to: 5432 }, { source: 'db', target: 'fn' }).allow.coveredBy, undefined);
  // ポートが分からない流れでは含めない
  assert.equal(coverage(undefined).allow.coveredBy, undefined);
  // 流れのほうが広い（許可していないポートも使う）ときも含めない
  const wider = { ...views, data: { ...views.data, nodes: [...views.data.nodes, 'db'], edges: [...views.data.edges, e('flow', 'fn', 'db', { id: 'tg', via: ['tg', 'tg2'] })] } };
  const portsOf = (id) => ({ 'sg:fn->db': ports['sg:fn->db'], tg: ports['sg:fn->db'], tg2: { protocol: 'tcp', from: 9090, to: 9090 } })[id];
  assert.equal(buildUnifiedView(wider, nodes, REGION, { portsOf }).edges.find((x) => x.id === 'sg:fn->db').coveredBy, undefined);
});

test('全リソース許可は、枠があれば枠へ、1つだけならそのリソースへ線を引く。図に無いサービスと AWS 全体はノードにも線にもしない', () => {
  const { nodes, views } = fixture();
  const broad = (target, label) => e('allow-broad', 'role', target, { label, layer: undefined });
  const withBroad = {
    ...views,
    permission: {
      ...views.permission,
      nodes: [...views.permission.nodes, 'all:ecr', 'all:s3', 'all:ses', 'all:*'],
      edges: [...views.permission.edges, broad('all:ecr', 'ecr:*'), broad('all:s3', 's3:GetObject'), broad('all:ses', 'ses:SendEmail'), broad('all:*', '*:*')],
    },
  };
  const scopes = ['all:ecr', 'all:s3', 'all:ses', 'all:*'].map((id) => node(id, 'all-scope'));
  const services = { repo: 'ecr', repo2: 'ecr', bucket: 's3', fn: 'lambda' };
  const u = buildUnifiedView(withBroad, [...nodes, ...scopes], REGION, { services });
  const broadEdges = u.edges.filter((x) => x.kind === 'allow-broad');
  assert.ok(broadEdges.every((x) => x.layer === 'permission'), 'IAM 許可と同じレイヤー');
  const ecrFrame = u.parents.repo;
  assert.ok(ecrFrame.startsWith('svc:'), 'ECR は2つあるので種類の枠に入る');
  assert.deepEqual(broadEdges.map((x) => `${x.source} -> ${x.target}`).sort(), [`fn -> ${ecrFrame}`, 'fn -> bucket'].sort());
  const toBucket = broadEdges.find((x) => x.target === 'bucket');
  assert.equal(toBucket.kind, 'allow-broad');
  assert.deepEqual(toBucket.via, ['runs-as:fn->role', 'allow-broad:role->all:s3']);
  // サービス全体のノードは出さない（許可の指摘は評価器が出す）
  assert.deepEqual(u.nodes.filter((id) => id.startsWith('all:')), []);
  assert.deepEqual(Object.values(u.parents).filter((id) => id.startsWith('all:')), []);
});
