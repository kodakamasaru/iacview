import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../model/extract/facts.mjs';
import { buildModel } from '../model/model.mjs';
import { factsOf, factsOfPath, modelOf } from './support/input.mjs';
import { cfg, factsWithSource, makePlan, pairsOf, refs, val } from './support/model.mjs';

const INFRA = new URL('../infra/', import.meta.url).pathname;
const plan = JSON.parse(readFileSync(new URL('../infra/plan.json', import.meta.url), 'utf8'));
const model = modelOf(factsOfPath(`${INFRA}plan.json`, INFRA));
const nodeOf = (id) => model.nodes.find((n) => n.id === id);
const settingOf = (id, label) => nodeOf(id).settings.find((s) => s.label === label)?.value;
const edgesOf = (view) => model.views[view].edges.map((e) => `${e.source} -> ${e.target}`);

test('参照は属性・インデックスを落としてリソースにし、ネストしたブロックの中も集め、リソースでないものは捨てる', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_lambda_function.f', 'aws_lambda_function', { environment: [{ variables: refs('aws_s3_bucket.a.bucket', 'local.name', 'aws_subnet.app[0].id', 'aws_subnet.app', 'data.aws_iam_policy_document.api.json') }] }),
        cfg('aws_s3_bucket.a', 'aws_s3_bucket'),
        cfg('aws_subnet.app', 'aws_subnet', {}, { count_expression: { constant_value: 1 } }),
      ],
    },
    planned: [val('aws_lambda_function.f', 'aws_lambda_function'), val('aws_s3_bucket.a', 'aws_s3_bucket'), val('aws_subnet.app[0]', 'aws_subnet')],
  });
  assert.deepEqual(pairsOf(extractFacts(plan), 'references').sort(), ['aws_lambda_function.f -> aws_s3_bucket.a', 'aws_lambda_function.f -> aws_subnet.app[0]']);
});

test('中間形でない入力には、分かるエラーを投げる', () => {
  assert.throws(() => extractFacts({}), /中間形が必要/);
});

test('過半数の名前に共通する接頭辞は、ノードの名前から落とす', () => {
  assert.equal(nodeOf('aws_sqs_queue.uploaded').name, 'uploaded');
  assert.equal(nodeOf('aws_sqs_queue.uploaded_dlq').name, 'uploaded-dlq');
  const pair = buildModel(makePlan({ root: { resources: [cfg('aws_s3_bucket.a', 'aws_s3_bucket'), cfg('aws_s3_bucket.b', 'aws_s3_bucket')] }, planned: [val('aws_s3_bucket.a', 'aws_s3_bucket', { bucket: 'a' }), val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' })] }));
  assert.deepEqual(['aws_s3_bucket.a', 'aws_s3_bucket.b'].map((id) => pair.nodes.find((n) => n.id === id).name), ['a', 'b']);
});

test('メタデータの取得だけの権限は、データの流れにしない', () => {
  const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: ['sqs:GetQueueAttributes', 's3:ListBucket', 's3:GetBucketLocation'], Resource: ['arn:aws:sqs:*:*:q', 'arn:aws:s3:::b'] }] });
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r') }),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', { role: refs('aws_iam_role.r.arn', 'aws_iam_role.r'), environment: [{ variables: refs('aws_sqs_queue.q.url', 'aws_sqs_queue.q', 'aws_s3_bucket.b.bucket', 'aws_s3_bucket.b') }] }),
        cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_role_policy.p', 'aws_iam_role_policy', { policy }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
      val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'q' }),
      val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' }),
    ],
  });
  const m = buildModel(plan);
  assert.ok(m.views.permission.edges.some((e) => e.target === 'aws_sqs_queue.q'));
  assert.deepEqual(m.views.data.edges.filter((e) => e.source === 'aws_lambda_function.fn' || e.target === 'aws_lambda_function.fn'), []);
});

test('同じ向き・種類の SG の許可は 1 本にまとめ、ラベルと根拠を結合する', () => {
  const e = model.views.network.edges.find((x) => x.source === 'aws_internet_gateway.main' && x.target === 'aws_lb.public');
  assert.equal(e.label, 'tcp/80, tcp/443');
  assert.equal(model.views.network.edges.filter((x) => x.source === e.source && x.target === e.target).length, 1);
  assert.ok(e.evidence.length >= 2);
});

test('ソースのブロックの開始行とコード片を、リソースに結び付ける', () => {
  const p = makePlan({ root: { resources: [cfg('aws_s3_bucket.a', 'aws_s3_bucket')] }, planned: [val('aws_s3_bucket.a', 'aws_s3_bucket', { bucket: 'a' })] });
  const facts = factsWithSource(p, { 'main.tf': 'locals {}\n\nresource "aws_s3_bucket" "a" {\n  bucket = "${local.x}"\n}\n' });
  assert.deepEqual(facts.sources['aws_s3_bucket.a'], {
    file: 'main.tf',
    line: 3,
    code: 'resource "aws_s3_bucket" "a" {\n  bucket = "${local.x}"\n}',
  });
});

test('NW 視点: SG ルールが リソース同士の通信として出る', () => {
  const edges = edgesOf('network');
  assert.ok(edges.includes('aws_internet_gateway.main -> aws_lb.public'));
  assert.ok(edges.includes('aws_lb.public -> aws_ecs_service.api'));
  assert.ok(edges.includes('aws_ecs_service.api -> aws_db_instance.main'));
  assert.ok(edges.includes('tier:aws_vpc.main:nat -> aws_nat_gateway.main'));
});

test('ALB の転送は使うポートを持ち、同じポートの SG の許可の線を含める（根拠は転送の線に残す）', () => {
  const unified = model.views.unified.edges.filter((e) => e.source === 'aws_lb.public' && e.target === 'aws_ecs_service.api');
  const flow = unified.find((e) => e.layer === 'data');
  const allow = unified.find((e) => e.layer === 'network');
  assert.equal(flow.label, 'HTTP :8080');
  assert.deepEqual(allow.coveredBy, [flow.id]);
  assert.ok(flow.evidence.some((x) => x.address === 'aws_vpc_security_group_ingress_rule.api_from_alb'));
});

test('ECS への転送のポートは、ターゲットグループの port ではなく、サービスが登録する container_port', () => {
  const edited = structuredClone(plan);
  const tg = (m) => m.resources.find((r) => r.type === 'aws_lb_target_group');
  tg(edited.planned_values.root_module).values.port = 3000;
  for (const r of edited.resource_changes ?? []) if (r.type === 'aws_lb_target_group' && r.change.after) r.change.after.port = 3000;
  const m = modelOf(factsOf(edited, { dir: INFRA }));
  const flow = m.views.unified.edges.find((e) => e.layer === 'data' && e.source === 'aws_lb.public' && e.target === 'aws_ecs_service.api');
  assert.equal(flow.label, 'HTTP :8080');
});

test('NW 視点: リソースは経路の行き先でまとめたサブネット層に入る', () => {
  const { parents } = model.views.network;
  assert.equal(parents['aws_ecs_service.api'], 'tier:aws_vpc.main:nat');
  assert.equal(parents['aws_db_instance.main'], 'tier:aws_vpc.main:none');
  assert.equal(parents['tier:aws_vpc.main:nat'], 'aws_vpc.main');
});

test('権限視点: ロールの権限が actions 付きで出る', () => {
  const e = model.views.permission.edges.find((x) => x.source === 'aws_iam_role.thumbnail' && x.target === 'aws_dynamodb_table.photos');
  assert.equal(e.label, 'dynamodb:PutItem/UpdateItem');
  assert.ok(edgesOf('permission').includes('aws_s3_bucket.uploads -> aws_sqs_queue.uploaded'));
});

test('データフロー視点: 明示的な配線は推定扱いにしない', () => {
  const e = model.views.data.edges.find((x) => x.source === 'aws_sqs_queue.uploaded' && x.target === 'aws_lambda_function.thumbnail');
  assert.equal(e.basis, 'declared');
  assert.equal(e.inferred, false);
});

test('依存: 参照 × 権限は、事実の組み合わせとして使う側 → 相手の線にする（推定ではない）', () => {
  const edges = edgesOf('data');
  const toThumbnails = model.views.data.edges.find((x) => x.source === 'aws_lambda_function.thumbnail' && x.target === 'aws_s3_bucket.thumbnails');
  assert.equal(toThumbnails.basis, 'resolved');
  assert.equal(toThumbnails.inferred, false);
  assert.ok(edges.includes('aws_lambda_function.thumbnail -> aws_s3_bucket.uploads'));
  assert.ok(edges.includes('aws_lambda_function.thumbnail -> aws_s3_bucket.thumbnails'));
});

test('依存: 配線（Event Source Mapping）がある組は、権限から作った線と二重にしない', () => {
  const pair = ['aws_lambda_function.thumbnail', 'aws_sqs_queue.uploaded'].sort().join('|');
  assert.equal(model.views.data.edges.filter((x) => [x.source, x.target].sort().join('|') === pair).length, 1);
});

test('依存: IAM が無くても 参照 × SG 許可 があれば、事実の組み合わせとして線にする', () => {
  const e = model.views.data.edges.find((x) => x.target === 'aws_db_instance.main');
  assert.equal(e.source, 'aws_ecs_service.api');
  assert.equal(e.basis, 'resolved');
  assert.equal(e.inferred, false);
});

test('すべての視点のノードがモデルのノード一覧に存在する', () => {
  const ids = new Set(model.nodes.map((n) => n.id));
  const missing = Object.values(model.views).flatMap((v) => v.nodes).filter((id) => !ids.has(id));
  assert.deepEqual(missing, []);
});

test('NW 視点: 0.0.0.0/0 からの許可は Internet Gateway 経由の線になり、外向きは NAT → IGW になる', () => {
  const edges = edgesOf('network');
  assert.ok(edges.includes('internet -> aws_internet_gateway.main'));
  assert.ok(edges.includes('aws_nat_gateway.main -> aws_internet_gateway.main'));
  assert.ok(!edges.includes('internet -> aws_lb.public'));
});

test('NW 視点: IGW へのルートの有無でパブリック / プライベートを判定し、VPC は Region の枠に入る', () => {
  assert.equal(nodeOf('tier:aws_vpc.main:internet-gateway').type, 'public-subnet');
  assert.equal(nodeOf('tier:aws_vpc.main:nat').type, 'private-subnet');
  assert.equal(nodeOf('tier:aws_vpc.main:none').type, 'private-subnet');
  assert.equal(model.views.network.parents['aws_vpc.main'], 'region:ap-northeast-1');
});

test('データフロー視点: VPC 内のリソースは VPC の枠、それ以外は Region の枠に入る', () => {
  const { parents } = model.views.data;
  assert.equal(parents['aws_ecs_service.api'], 'aws_vpc.main');
  assert.equal(parents['aws_s3_bucket.uploads'], 'region:ap-northeast-1');
  assert.equal(parents.internet, undefined);
});

test('データフロー視点: DLQ への redrive は明示的な流れとして出る', () => {
  assert.ok(edgesOf('data').includes('aws_sqs_queue.uploaded -> aws_sqs_queue.uploaded_dlq'));
});

test('主要な設定: 関連リソースの値も集める（ECS ならタスク定義とターゲットグループ）', () => {
  assert.equal(settingOf('aws_ecs_service.api', 'CPU / メモリ'), '0.5 vCPU / 1 GB（ARM64）');
  assert.equal(settingOf('aws_ecs_service.api', 'ヘルスチェック'), 'HTTP /healthz → 200（15秒ごと、3回失敗で除外）');
  assert.ok(settingOf('aws_ecs_service.api', '環境変数').startsWith('UPLOAD_BUCKET = aws_s3_bucket.uploads'));
  assert.equal(settingOf('aws_ecs_service.api', 'シークレット'), 'DB_PASSWORD = aws_secretsmanager_secret.db.arn');
  assert.equal(settingOf('aws_s3_bucket.uploads', 'パブリックアクセス'), 'すべてブロック');
  assert.equal(settingOf('aws_sqs_queue.uploaded', 'DLQ'), 'photo-share-uploaded-dlq（5回失敗で移動）');
});

test('主要な設定: apply まで決まらない値は「未確定」と明示する', () => {
  const endpoint = nodeOf('aws_db_instance.main').settings.find((s) => s.label === 'エンドポイント');
  assert.deepEqual(endpoint, { label: 'エンドポイント', value: '未確定', pending: true });
});

test('主要な設定: ノードの下に出す要約を作る', () => {
  assert.equal(nodeOf('aws_db_instance.main').summary, 'postgres 16.4 · db.t4g.medium · Multi-AZ');
  assert.equal(nodeOf('aws_lb.public').summary, 'internet-facing · HTTP:80, HTTPS:443');
});

test('処理フローは Internet と、実行時にリクエストが通らないリソースを出さない', () => {
  assert.ok(edgesOf('data').some((e) => e.startsWith('internet ->')));
  assert.ok(!model.views.flow.nodes.includes('internet'));
  const types = ['aws_codepipeline', 'aws_codebuild_project', 'aws_ecr_repository', 'aws_route53_zone', 'aws_lb'];
  const offPath = extractFacts(makePlan({ root: { resources: types.map((t) => cfg(`${t}.x`, t)) }, planned: types.map((t) => val(`${t}.x`, t)) })).resources.map((r) => [r.type, r.offPath === true]);
  assert.deepEqual(Object.fromEntries(offPath), { aws_codepipeline: true, aws_codebuild_project: true, aws_ecr_repository: true, aws_route53_zone: true, aws_lb: false });
});
