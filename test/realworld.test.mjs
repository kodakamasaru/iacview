import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../model/extract/facts.mjs';
import { deriveModel } from '../model/derive/model.mjs';
import { evaluate } from '../model/evaluate/evaluate.mjs';
import { cfg, edgesOf, factsWithSource, makePlan, pairsOf, refs, relationsOf, val } from './support/inputs/model.mjs';
import { buildModel } from './support/inputs/input.mjs';

test('module の output と var をたどって、モジュールの外と中のリソースを結ぶ', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_s3_bucket_notification.n', 'aws_s3_bucket_notification', { bucket: refs('aws_s3_bucket.b.id', 'aws_s3_bucket.b'), queue: [{ queue_arn: refs('module.q.arn', 'module.q') }] }),
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
      ],
      module_calls: {
        q: {
          expressions: { bucket_arn: refs('aws_s3_bucket.b.arn', 'aws_s3_bucket.b') },
          module: {
            resources: [cfg('aws_sqs_queue.this', 'aws_sqs_queue'), cfg('aws_lambda_function.consumer', 'aws_lambda_function', { environment: [{ variables: refs('var.bucket_arn') }] })],
            outputs: { arn: { expression: refs('aws_sqs_queue.this[0].arn', 'aws_sqs_queue.this') } },
          },
        },
      },
    },
    planned: [
      val('aws_s3_bucket_notification.n', 'aws_s3_bucket_notification', { queue: [{ events: ['s3:ObjectCreated:*'] }] }),
      val('module.q.aws_sqs_queue.this[0]', 'aws_sqs_queue', { name: 'q' }),
      val('module.q.aws_lambda_function.consumer', 'aws_lambda_function', { function_name: 'consumer' }),
      val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' }),
    ],
  });
  const facts = extractFacts(plan);
  assert.ok(pairsOf(facts, 'flow').includes('aws_s3_bucket.b -> module.q.aws_sqs_queue.this[0]'));
  assert.deepEqual(pairsOf(facts, 'references'), ['module.q.aws_lambda_function.consumer -> aws_s3_bucket.b']);
});

test('locals をソースから読んで、local 経由の参照も解決する', () => {
  const plan = makePlan({
    root: { resources: [cfg('aws_lambda_function.f', 'aws_lambda_function', { environment: [{ variables: refs('local.table') }] }), cfg('aws_dynamodb_table.t', 'aws_dynamodb_table')] },
    planned: [val('aws_lambda_function.f', 'aws_lambda_function'), val('aws_dynamodb_table.t', 'aws_dynamodb_table')],
  });
  assert.deepEqual(pairsOf(extractFacts(plan), 'references'), []);
  const facts = factsWithSource(plan, { 'main.tf': 'locals {\n  table = aws_dynamodb_table.t.name\n  other = {\n    d = var.x\n  }\n}\n' });
  assert.deepEqual(pairsOf(facts, 'references'), ['aws_lambda_function.f -> aws_dynamodb_table.t']);
});

test('for_each の each.value は、モジュールに渡した map のうち自分のキーの分だけを引き継ぐ', () => {
  const plan = makePlan({
    root: {
      resources: [cfg('aws_security_group.a', 'aws_security_group'), cfg('aws_security_group.b', 'aws_security_group')],
      module_calls: {
        ep: {
          expressions: { endpoints: refs('aws_security_group.a.id', 'aws_security_group.b.id') },
          module: { resources: [cfg('aws_vpc_endpoint.this', 'aws_vpc_endpoint', { security_group_ids: refs('each.value.sgs', 'each.value') }, { for_each_expression: refs('var.endpoints') })] },
        },
      },
    },
    planned: [val('aws_security_group.a', 'aws_security_group'), val('aws_security_group.b', 'aws_security_group'), val('module.ep.aws_vpc_endpoint.this["s3"]', 'aws_vpc_endpoint'), val('module.ep.aws_vpc_endpoint.this["rds"]', 'aws_vpc_endpoint')],
  });
  const facts = factsWithSource(plan, {
    'main.tf': 'module "ep" {\n  source = "./ep"\n  endpoints = {\n    s3 = {\n      sgs = [aws_security_group.a.id]\n    }\n    rds = {\n      sgs = [aws_security_group.b.id]\n    }\n  }\n}\n',
    'ep/main.tf': 'resource "aws_vpc_endpoint" "this" {\n  for_each           = var.endpoints\n  security_group_ids = each.value.sgs\n}\n',
  });
  const firewalls = pairsOf(facts, 'in-firewall');
  assert.ok(firewalls.includes('module.ep.aws_vpc_endpoint.this["s3"] -> aws_security_group.a'));
  assert.ok(firewalls.includes('module.ep.aws_vpc_endpoint.this["rds"] -> aws_security_group.b'));
  assert.ok(!firewalls.includes('module.ep.aws_vpc_endpoint.this["s3"] -> aws_security_group.b'));
  assert.ok(!firewalls.includes('module.ep.aws_vpc_endpoint.this["rds"] -> aws_security_group.a'));
});

test('インスタンスの指定: x["key"] はそのインスタンス、x[each.key] / x[count.index] は自分と同じキー・番号のインスタンス', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_s3_bucket.this', 'aws_s3_bucket', {}, { for_each_expression: { constant_value: ['raw', 'curated'] } }),
        cfg('aws_iam_role.task', 'aws_iam_role', {}, { for_each_expression: { constant_value: ['web', 'admin'] } }),
        cfg('aws_lambda_function.f', 'aws_lambda_function', { environment: [{ variables: refs('aws_s3_bucket.this["raw"].bucket', 'aws_s3_bucket.this["raw"]', 'aws_s3_bucket.this') }] }),
        cfg('aws_ecs_task_definition.td', 'aws_ecs_task_definition', { task_role_arn: refs('aws_iam_role.task', 'each.key') }, { for_each_expression: { constant_value: ['web', 'admin'] } }),
        cfg('aws_ecs_service.svc', 'aws_ecs_service', { task_definition: refs('aws_ecs_task_definition.td', 'each.key') }, { for_each_expression: { constant_value: ['web', 'admin'] } }),
        cfg('aws_subnet.app', 'aws_subnet', {}, { count_expression: { constant_value: 2 } }),
        cfg('aws_instance.app', 'aws_instance', { subnet_id: refs('aws_subnet.app', 'count.index') }, { count_expression: { constant_value: 2 } }),
      ],
    },
    planned: [
      val('aws_s3_bucket.this["raw"]', 'aws_s3_bucket', { bucket: 'raw' }),
      val('aws_s3_bucket.this["curated"]', 'aws_s3_bucket', { bucket: 'curated' }),
      val('aws_iam_role.task["web"]', 'aws_iam_role'),
      val('aws_iam_role.task["admin"]', 'aws_iam_role'),
      val('aws_lambda_function.f', 'aws_lambda_function'),
      val('aws_ecs_task_definition.td["web"]', 'aws_ecs_task_definition'),
      val('aws_ecs_task_definition.td["admin"]', 'aws_ecs_task_definition'),
      val('aws_subnet.app[0]', 'aws_subnet'),
      val('aws_subnet.app[1]', 'aws_subnet'),
      val('aws_ecs_service.svc["web"]', 'aws_ecs_service'),
      val('aws_ecs_service.svc["admin"]', 'aws_ecs_service'),
      val('aws_instance.app[0]', 'aws_instance'),
      val('aws_instance.app[1]', 'aws_instance'),
    ],
  });
  const facts = extractFacts(plan);
  assert.deepEqual(pairsOf(facts, 'references'), ['aws_lambda_function.f -> aws_s3_bucket.this["raw"]']);
  assert.deepEqual(pairsOf(facts, 'runs-as'), ['aws_ecs_service.svc["admin"] -> aws_iam_role.task["admin"]', 'aws_ecs_service.svc["web"] -> aws_iam_role.task["web"]']);
  assert.deepEqual(pairsOf(facts, 'in-subnet'), ['aws_instance.app[0] -> aws_subnet.app[0]', 'aws_instance.app[1] -> aws_subnet.app[1]']);
});

test('for_each = local.map の each.value は、locals の map のうち自分のキーの分だけを引き継ぐ（キーは空白や記号を含んでもよい）', () => {
  const localsCode = [
    'locals {',
    '  routes = {',
    '    "GET /products"      = { fn = aws_lambda_function.list, auth = false }',
    '    "GET /products/{id}" = { fn = aws_lambda_function.detail, auth = false }',
    '  }',
    '}',
  ].join('\n');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_apigatewayv2_api.api', 'aws_apigatewayv2_api'),
        cfg('aws_lambda_function.list', 'aws_lambda_function'),
        cfg('aws_lambda_function.detail', 'aws_lambda_function'),
        cfg('aws_apigatewayv2_integration.route', 'aws_apigatewayv2_integration', { api_id: refs('aws_apigatewayv2_api.api.id', 'aws_apigatewayv2_api.api'), integration_uri: refs('each.value.fn.invoke_arn', 'each.value.fn', 'each.value') }, { for_each_expression: refs('local.routes') }),
      ],
    },
    planned: [
      val('aws_apigatewayv2_api.api', 'aws_apigatewayv2_api'),
      val('aws_lambda_function.list', 'aws_lambda_function'),
      val('aws_lambda_function.detail', 'aws_lambda_function'),
      val('aws_apigatewayv2_integration.route["GET /products"]', 'aws_apigatewayv2_integration'),
      val('aws_apigatewayv2_integration.route["GET /products/{id}"]', 'aws_apigatewayv2_integration'),
    ],
  });
  const facts = factsWithSource(plan, { 'main.tf': localsCode });
  const integrated = (address) => relationsOf(facts, 'flow').filter((r) => r.evidence.some((e) => e.address === address)).map((r) => r.to);
  assert.deepEqual(integrated('aws_apigatewayv2_integration.route["GET /products/{id}"]'), ['aws_lambda_function.detail']);
  assert.deepEqual(integrated('aws_apigatewayv2_integration.route["GET /products"]'), ['aws_lambda_function.list']);
});

test('var.x.key は、モジュールに渡したオブジェクトのそのキーの参照だけを引き継ぐ', () => {
  const plan = makePlan({
    root: {
      resources: [cfg('aws_api_gateway_rest_api.api', 'aws_api_gateway_rest_api'), cfg('aws_sqs_queue.q', 'aws_sqs_queue')],
      module_calls: {
        fn: {
          expressions: { cfg: refs('aws_api_gateway_rest_api.api.id', 'aws_api_gateway_rest_api.api', 'aws_sqs_queue.q.arn', 'aws_sqs_queue.q') },
          module: {
            resources: [
              cfg('aws_lambda_function.f', 'aws_lambda_function'),
              cfg('aws_lambda_permission.p', 'aws_lambda_permission', { function_name: refs('aws_lambda_function.f.function_name', 'aws_lambda_function.f'), source_arn: refs('var.cfg.api_id', 'var.cfg') }),
            ],
          },
        },
      },
    },
    planned: [
      val('aws_api_gateway_rest_api.api', 'aws_api_gateway_rest_api'),
      val('aws_sqs_queue.q', 'aws_sqs_queue'),
      val('module.fn.aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f' }),
      val('module.fn.aws_lambda_permission.p', 'aws_lambda_permission', { principal: 'apigateway.amazonaws.com', action: 'lambda:InvokeFunction' }),
    ],
  });
  const facts = factsWithSource(plan, {
    'main.tf': 'module "fn" {\n  source = "./fn"\n  cfg = {\n    api_id    = aws_api_gateway_rest_api.api.id\n    queue_arn = aws_sqs_queue.q.arn\n    ids = [\n      aws_sqs_queue.q.id,\n    ]\n    name = "x"\n  }\n}\n',
    'fn/main.tf': 'resource "aws_lambda_permission" "p" {\n  source_arn = var.cfg.api_id\n}\n',
  });
  assert.deepEqual(pairsOf(facts, 'resource-policy'), ['aws_api_gateway_rest_api.api -> module.fn.aws_lambda_function.f']);
});

test('dynamic ブロックの参照（configuration に出ない）をソースから補う', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_lb.a', 'aws_lb'),
        cfg('aws_lb_listener.l', 'aws_lb_listener', { load_balancer_arn: refs('aws_lb.a.arn', 'aws_lb.a'), default_action: [{ target_group_arn: refs('aws_lb_target_group.tg.arn', 'aws_lb_target_group.tg') }] }),
        cfg('aws_ecs_service.s', 'aws_ecs_service'),
        cfg('aws_lb_target_group.tg', 'aws_lb_target_group'),
      ],
    },
    planned: [
      val('aws_lb.a', 'aws_lb', { load_balancer_type: 'application' }),
      val('aws_lb_listener.l', 'aws_lb_listener', { port: 80, protocol: 'HTTP' }),
      val('aws_ecs_service.s', 'aws_ecs_service', { name: 's' }),
      val('aws_lb_target_group.tg', 'aws_lb_target_group', { name: 'tg', port: 80 }),
    ],
  });
  const code = 'resource "aws_ecs_service" "s" {\n  dynamic "load_balancer" {\n    for_each = [aws_lb_target_group.tg.arn]\n    content {\n      target_group_arn = load_balancer.value\n    }\n  }\n}\n';
  const without = extractFacts(plan);
  const facts = factsWithSource(plan, { 'main.tf': code });
  assert.ok(!pairsOf(without, 'flow').includes('aws_lb.a -> aws_ecs_service.s'));
  assert.ok(pairsOf(facts, 'flow').includes('aws_lb.a -> aws_ecs_service.s'));
});

test('ARN の文字列（ワイルドカード可）を、名前でリソースと突き合わせる', () => {
  const statement = (action, resource) => ({ Effect: 'Allow', Action: action, Resource: resource });
  const policy = JSON.stringify({
    Statement: [
      statement('dynamodb:GetItem', 'arn:aws:dynamodb:*:*:table/Movies'),
      statement('dynamodb:PutItem', 'arn:aws:dynamodb:*:*:table/Other'),
      statement('sqs:SendMessage', 'arn:aws:sqs:*:*:Movies'),
      statement('s3:GetObject', 'arn:aws:s3:::uploads/*'),
      statement('secretsmanager:GetSecretValue', 'arn:aws:secretsmanager:us-east-1:123456789012:secret:db-*'),
      statement('rds-db:connect', ['arn:aws:rds-db:*:*:dbuser:cluster-ABC/app', 'arn:aws:rds-db:*:*:dbuser:db-ABC/app']),
    ],
  });
  const plan = makePlan({
    root: { resources: [cfg('aws_iam_role.r', 'aws_iam_role'), cfg('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r') })] },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_role_policy.p', 'aws_iam_role_policy', { policy }),
      val('aws_dynamodb_table.t', 'aws_dynamodb_table', { name: 'Movies' }),
      val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'uploads' }),
      val('aws_secretsmanager_secret.s', 'aws_secretsmanager_secret', { name: 'db' }),
      val('aws_rds_cluster.c', 'aws_rds_cluster', { cluster_resource_id: 'cluster-ABC' }),
      val('aws_rds_cluster.other', 'aws_rds_cluster', { cluster_resource_id: 'cluster-OTHER' }),
      val('aws_db_instance.d', 'aws_db_instance', { resource_id: 'db-ABC' }),
    ],
  });
  const actionsTo = Object.fromEntries(relationsOf(extractFacts(plan), 'grant').map((r) => [r.to, r.detail.actions]));
  assert.deepEqual(actionsTo['aws_dynamodb_table.t'], ['dynamodb:GetItem']);
  assert.deepEqual(actionsTo['aws_s3_bucket.b'], ['s3:GetObject']);
  assert.deepEqual(actionsTo['aws_secretsmanager_secret.s'], ['secretsmanager:GetSecretValue']);
  assert.deepEqual(actionsTo['aws_rds_cluster.c'], ['rds-db:connect']);
  assert.deepEqual(actionsTo['aws_db_instance.d'], ['rds-db:connect']);
  assert.equal(actionsTo['aws_rds_cluster.other'], undefined);
  assert.deepEqual(actionsTo['external:arn:aws:dynamodb:*:*:table/Other'], ['dynamodb:PutItem']);
  assert.deepEqual(actionsTo['external:arn:aws:sqs:*:*:Movies'], ['sqs:SendMessage']);
});

test('環境変数の値（名前・キューの URL）からリソースを探す', () => {
  const plan = makePlan({
    root: { resources: [cfg('aws_lambda_function.by_url', 'aws_lambda_function'), cfg('aws_lambda_function.by_name', 'aws_lambda_function'), cfg('aws_lambda_function.unmatched', 'aws_lambda_function'), cfg('aws_sqs_queue.q', 'aws_sqs_queue'), cfg('aws_sqs_queue.other', 'aws_sqs_queue')] },
    planned: [
      val('aws_lambda_function.by_url', 'aws_lambda_function', { function_name: 'by-url', environment: [{ variables: { QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/123456789012/jobs' } }] }),
      val('aws_lambda_function.by_name', 'aws_lambda_function', { function_name: 'by-name', environment: [{ variables: { QUEUE_NAME: 'jobs' } }] }),
      val('aws_lambda_function.unmatched', 'aws_lambda_function', { function_name: 'unmatched', environment: [{ variables: { QUEUE_NAME: 'nothing' } }] }),
      val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'jobs' }),
      val('aws_sqs_queue.other', 'aws_sqs_queue', { name: 'other' }),
    ],
  });
  assert.deepEqual(pairsOf(extractFacts(plan), 'references').sort(), ['aws_lambda_function.by_name -> aws_sqs_queue.q', 'aws_lambda_function.by_url -> aws_sqs_queue.q']);
});

test('sensitive な値はモデルに入れる前に伏せる', () => {
  const plan = makePlan({
    root: { resources: [cfg('aws_db_instance.d', 'aws_db_instance')] },
    planned: [val('aws_db_instance.d', 'aws_db_instance', { identifier: 'db', password: 'p@ssw0rd-secret' }, { sensitive_values: { password: true } })],
  });
  const model = buildModel(plan);
  assert.ok(!JSON.stringify(model).includes('p@ssw0rd-secret'));
});

test('sensitive な値がコード片にリテラルで書かれていても伏せる（属性名が password などでなくても）', () => {
  const code = 'resource "aws_ssm_parameter" "p" {\n  type  = "SecureString"\n  value = "hardcoded-s3cret"\n}';
  const plan = makePlan({
    root: { resources: [cfg('aws_ssm_parameter.p', 'aws_ssm_parameter')] },
    planned: [val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', type: 'SecureString', value: 'hardcoded-s3cret' }, { sensitive_values: { value: true } })],
  });
  const model = buildModel(plan, { 'aws_ssm_parameter.p': { file: 'main.tf', line: 1, code } });
  assert.ok(!JSON.stringify(model).includes('hardcoded-s3cret'));
  assert.match(model.sources['aws_ssm_parameter.p'].code, /value = "\*{8}"/);
  assert.match(model.sources['aws_ssm_parameter.p'].code, /type {2}= "SecureString"/);
});

test('sensitive な文字列が別の値の途中に入っていても、設定の表示には出さない', () => {
  const arn = 'arn:aws:states:ap-northeast-1:043210987654:stateMachine:x';
  const plan = makePlan({
    root: { resources: [cfg('aws_ssm_parameter.p', 'aws_ssm_parameter'), cfg('aws_lambda_function.f', 'aws_lambda_function')] },
    planned: [
      val('aws_ssm_parameter.p', 'aws_ssm_parameter', { name: 'p', value: '043210987654' }, { sensitive_values: { value: true } }),
      val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', environment: [{ variables: { TARGET: arn } }] }),
    ],
  });
  const model = buildModel(plan);
  const fn = model.nodes.find((n) => n.id === 'aws_lambda_function.f');
  assert.ok(!JSON.stringify(fn.settings).includes('043210987654'));
  assert.ok(!JSON.stringify(model.configs[fn.id]).includes('043210987654'));
  assert.deepEqual(fn.settings.find((s) => s.label === '環境変数').items, ['TARGET = arn:aws:states:ap-northeast-1:********:stateMachine:x']);
});

test('値が確定したポリシー JSON（ヒアドキュメントや jsonencode）を読み、Resource を名前で突き合わせる', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_policy.p', 'aws_iam_policy'),
        cfg('aws_iam_role_policy_attachment.a', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.r.name', 'aws_iam_role.r'), policy_arn: refs('aws_iam_policy.p.arn', 'aws_iam_policy.p') }),
        cfg('aws_dynamodb_table.t', 'aws_dynamodb_table'),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_policy.p', 'aws_iam_policy', { policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: ['dynamodb:PutItem'], Resource: 'arn:aws:dynamodb:*:*:table/Movies' }] }) }),
      val('aws_iam_role_policy_attachment.a', 'aws_iam_role_policy_attachment'),
      val('aws_dynamodb_table.t', 'aws_dynamodb_table', { name: 'Movies' }),
    ],
  });
  const grants = relationsOf(extractFacts(plan), 'grant');
  assert.deepEqual(grants.map((g) => [g.from, g.to, g.detail.actions]), [['aws_iam_role.r', 'aws_dynamodb_table.t', ['dynamodb:PutItem']]]);
});

test('aws_iam_policy をロールにアタッチした権限と、AWS 管理ポリシーを読む', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_policy.p', 'aws_iam_policy'),
        cfg('aws_iam_role_policy_attachment.a', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.r.name', 'aws_iam_role.r'), policy_arn: refs('aws_iam_policy.p.arn', 'aws_iam_policy.p') }),
        cfg('aws_iam_role_policy_attachment.m', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.r.name', 'aws_iam_role.r'), policy_arn: { constant_value: 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess' } }),
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_policy.p', 'aws_iam_policy', { policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::data/*' }] }) }),
      val('aws_iam_role_policy_attachment.a', 'aws_iam_role_policy_attachment'),
      val('aws_iam_role_policy_attachment.m', 'aws_iam_role_policy_attachment', { policy_arn: 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess' }),
      val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'data' }),
    ],
  });
  const targets = pairsOf(extractFacts(plan), 'grant');
  assert.ok(targets.includes('aws_iam_role.r -> aws_s3_bucket.b'));
  assert.ok(targets.includes('aws_iam_role.r -> preset:AmazonS3ReadOnlyAccess'));
});

test('ノードの要約に null / undefined を出さない（イメージの Lambda、キャパシティープロバイダーの ECS、データソースのタスク定義）', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_lambda_function.img', 'aws_lambda_function'),
        cfg('aws_ecs_task_definition.api', 'aws_ecs_task_definition'),
        { ...cfg('data.aws_ecs_task_definition.latest', 'aws_ecs_task_definition'), mode: 'data' },
        cfg('aws_ecs_service.api', 'aws_ecs_service', { task_definition: refs('data.aws_ecs_task_definition.latest.arn', 'data.aws_ecs_task_definition.latest') }),
      ],
    },
    planned: [
      val('aws_lambda_function.img', 'aws_lambda_function', { function_name: 'img', package_type: 'Image', runtime: null, memory_size: 512, timeout: 60 }),
      val('aws_ecs_task_definition.api', 'aws_ecs_task_definition', { family: 'api-stg', cpu: '512', memory: '1024' }),
      { ...val('data.aws_ecs_task_definition.latest', 'aws_ecs_task_definition', { task_definition: 'api-stg' }), mode: 'data' },
      val('aws_ecs_service.api', 'aws_ecs_service', { name: 'api', launch_type: null, capacity_provider_strategy: [{ capacity_provider: 'FARGATE_SPOT' }], desired_count: 1 }),
    ],
  });
  const nodes = buildModel(plan).nodes;
  const summaryOf = (id) => nodes.find((n) => n.id === id).summary;
  assert.equal(summaryOf('aws_lambda_function.img'), 'コンテナイメージ · x86_64 · 512MB / 60秒');
  assert.equal(summaryOf('aws_ecs_service.api'), 'FARGATE_SPOT · 0.5 vCPU / 1 GB · ×1');
});

test('値が未確定のポリシーは文ごとに読む（モジュールの変数で渡した文は、呼び出し側のコードから読む）', () => {
  const policyCode = [
    'resource "aws_iam_role_policy" "this" {',
    '  policy = jsonencode({',
    '    Statement = concat(',
    '      [{ Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.this.arn}:*" }],',
    '      [for s in var.statements : { Effect = "Allow", Action = s.actions, Resource = s.resources }],',
    '    )',
    '  })',
    '}',
  ].join('\n');
  const callCode = [
    'module "fn" {',
    '  source = "./modules/fn"',
    '  statements = [',
    '    { actions = ["dynamodb:GetItem"], resources = [aws_dynamodb_table.products.arn] },',
    '    { actions = ["kinesis:PutRecord"], resources = [aws_kinesis_stream.clicks.arn] },',
    '  ]',
    '}',
  ].join('\n');
  const plan = makePlan({
    root: {
      resources: [cfg('aws_dynamodb_table.products', 'aws_dynamodb_table'), cfg('aws_kinesis_stream.clicks', 'aws_kinesis_stream')],
      module_calls: {
        fn: {
          expressions: { statements: refs('aws_dynamodb_table.products.arn', 'aws_dynamodb_table.products', 'aws_kinesis_stream.clicks.arn', 'aws_kinesis_stream.clicks') },
          module: {
            resources: [
              cfg('aws_iam_role.this', 'aws_iam_role'),
              cfg('aws_cloudwatch_log_group.this', 'aws_cloudwatch_log_group'),
              cfg('aws_iam_role_policy.this', 'aws_iam_role_policy', { role: refs('aws_iam_role.this.id', 'aws_iam_role.this'), policy: refs('aws_cloudwatch_log_group.this.arn', 'aws_cloudwatch_log_group.this', 'var.statements') }),
            ],
          },
        },
      },
    },
    planned: [
      val('aws_dynamodb_table.products', 'aws_dynamodb_table', { name: 'products' }),
      val('aws_kinesis_stream.clicks', 'aws_kinesis_stream', { name: 'clicks' }),
      val('module.fn.aws_iam_role.this', 'aws_iam_role', { name: 'fn' }),
      val('module.fn.aws_cloudwatch_log_group.this', 'aws_cloudwatch_log_group', { name: '/aws/lambda/fn' }),
      val('module.fn.aws_iam_role_policy.this', 'aws_iam_role_policy'),
    ],
    changes: [{ address: 'module.fn.aws_iam_role_policy.this', change: { after_unknown: { policy: true } } }],
  });
  const sources = {
    'module.fn.aws_iam_role_policy.this': { file: 'modules/fn/main.tf', line: 1, code: policyCode },
    'module.fn': { file: 'main.tf', line: 1, code: callCode },
  };
  const grants = relationsOf(extractFacts(plan, sources), 'grant');
  const actionsTo = (target) => grants.filter((g) => g.to === target).flatMap((g) => g.detail.actions).sort();
  assert.deepEqual(actionsTo('aws_dynamodb_table.products'), ['dynamodb:GetItem']);
  assert.deepEqual(actionsTo('aws_kinesis_stream.clicks'), ['kinesis:PutRecord']);
});

test('値が未確定のポリシーの var.x.field は、モジュールの呼び出し側の引数までたどる', () => {
  const policyCode = [
    'resource "aws_s3_bucket_policy" "this" {',
    '  bucket = aws_s3_bucket.this.id',
    '  policy = jsonencode({ Statement = [{',
    '    Effect = "Allow"',
    '    Principal = { Service = "cloudfront.amazonaws.com" }',
    '    Action = "s3:GetObject"',
    '    Resource = "${aws_s3_bucket.this.arn}/*"',
    '    Condition = { StringEquals = { "AWS:SourceArn" : var.cdn.distribution_arn } }',
    '  }] })',
    '}',
  ].join('\n');
  const callCode = [
    'module "s3" {',
    '  source = "./modules/s3"',
    '  cdn = {',
    '    distribution_arn = aws_cloudfront_distribution.main.arn',
    '    log_bucket_arn   = aws_cloudfront_distribution.other.arn',
    '  }',
    '}',
  ].join('\n');
  const plan = makePlan({
    root: {
      resources: [cfg('aws_cloudfront_distribution.main', 'aws_cloudfront_distribution'), cfg('aws_cloudfront_distribution.other', 'aws_cloudfront_distribution')],
      module_calls: {
        s3: {
          expressions: { cdn: refs('aws_cloudfront_distribution.main.arn', 'aws_cloudfront_distribution.main', 'aws_cloudfront_distribution.other.arn', 'aws_cloudfront_distribution.other') },
          module: {
            resources: [
              cfg('aws_s3_bucket.this', 'aws_s3_bucket'),
              cfg('aws_s3_bucket_policy.this', 'aws_s3_bucket_policy', { bucket: refs('aws_s3_bucket.this.id', 'aws_s3_bucket.this'), policy: refs('aws_s3_bucket.this.arn', 'aws_s3_bucket.this', 'var.cdn.distribution_arn', 'var.cdn') }),
            ],
            variables: { cdn: {} },
          },
        },
      },
    },
    planned: [
      val('aws_cloudfront_distribution.main', 'aws_cloudfront_distribution'),
      val('aws_cloudfront_distribution.other', 'aws_cloudfront_distribution'),
      val('module.s3.aws_s3_bucket.this', 'aws_s3_bucket', { bucket: 'b' }),
      val('module.s3.aws_s3_bucket_policy.this', 'aws_s3_bucket_policy'),
    ],
    changes: [{ address: 'module.s3.aws_s3_bucket_policy.this', change: { after_unknown: { policy: true } } }],
  });
  const sources = { 'module.s3.aws_s3_bucket_policy.this': { file: 'modules/s3/main.tf', line: 1, code: policyCode }, 'module.s3': { file: 'main.tf', line: 1, code: callCode } };
  const policies = relationsOf(extractFacts(plan, sources), 'resource-policy');
  assert.deepEqual(policies.map((p) => [p.from, p.to, p.basis]), [['aws_cloudfront_distribution.main', 'module.s3.aws_s3_bucket.this', 'resolved']]);
});

function loopGrantBasis(resource, bucketForEach) {
  const code = ['resource "aws_iam_role_policy" "p" {', `  policy = jsonencode({ Statement = [{ Effect = "Allow", Action = ["s3:GetObject"], Resource = ${resource} }] })`, '}'].join('\n');
  const bucketCode = ['resource "aws_s3_bucket" "b" {', `  for_each = ${bucketForEach}`, '}'].join('\n');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r'), policy: refs('aws_s3_bucket.b', 'local.names') }),
      ],
    },
    planned: [val('aws_s3_bucket.b["x"]', 'aws_s3_bucket', { bucket: 'x' }), val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }), val('aws_iam_role_policy.p', 'aws_iam_role_policy')],
    changes: [{ address: 'aws_iam_role_policy.p', change: { after_unknown: { policy: true } } }],
  });
  const sources = { 'aws_iam_role_policy.p': { file: 'main.tf', line: 1, code }, 'aws_s3_bucket.b': { file: 'main.tf', line: 1, code: bucketCode } };
  return relationsOf(extractFacts(plan, sources), 'grant').find((g) => g.to === 'aws_s3_bucket.b["x"]').basis;
}

test('Resource の for 式は、推定のまま', () => {
  assert.equal(loopGrantBasis('[for b in aws_s3_bucket.b : b.arn]', 'local.names'), 'inferred');
});

function queuePolicyOf(statement) {
  const code = ['resource "aws_sqs_queue_policy" "p" {', '  queue_url = aws_sqs_queue.q.id', '  policy = jsonencode({ Statement = [', statement, '  ] })', '}'].join('\n');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
        cfg('aws_sns_topic.t', 'aws_sns_topic'),
        cfg('aws_sqs_queue_policy.p', 'aws_sqs_queue_policy', { queue_url: refs('aws_sqs_queue.q.id', 'aws_sqs_queue.q'), policy: refs('aws_sqs_queue.q.arn', 'aws_sqs_queue.q', 'aws_sns_topic.t.arn', 'aws_sns_topic.t') }),
      ],
    },
    planned: [val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'q' }), val('aws_sns_topic.t', 'aws_sns_topic', { name: 't' }), val('aws_sqs_queue_policy.p', 'aws_sqs_queue_policy')],
    changes: [{ address: 'aws_sqs_queue_policy.p', change: { after_unknown: { policy: true } } }],
  });
  return relationsOf(extractFacts(plan, { 'aws_sqs_queue_policy.p': { file: 'main.tf', line: 1, code } }), 'resource-policy').map((r) => [r.from, r.to, r.basis]);
}

test('リソースポリシーの呼び出し元は、aws:SourceArn に書かれていれば確か', () => {
  const single = queuePolicyOf('{ Effect = "Allow", Action = "sqs:SendMessage", Resource = aws_sqs_queue.q.arn, Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.t.arn } } },');
  const list = queuePolicyOf('{ Effect = "Allow", Action = "sqs:SendMessage", Resource = aws_sqs_queue.q.arn, Condition = { ArnEquals = { "aws:SourceArn" = [aws_sns_topic.t.arn] } } },');
  [single, list].forEach((policies) => assert.deepEqual(policies, [['aws_sns_topic.t', 'aws_sqs_queue.q', 'resolved']]));
});

test('heredoc の JSON でも、HCL と同じように読む', () => {
  const statement = '{ "Effect": "Allow", "Action": "sqs:SendMessage", "Resource": "${aws_sqs_queue.q.arn}", "Condition": { "ArnEquals": { "aws:SourceArn": "${aws_sns_topic.t.arn}" } } }';
  assert.deepEqual(queuePolicyOf(statement), [['aws_sns_topic.t', 'aws_sqs_queue.q', 'resolved']]);
  assert.equal(bucketGrantBasis(['{ "Effect": "Allow", "Action": ["s3:GetObject"], "Resource": "${aws_s3_bucket.b.arn}/*" }']), 'resolved');
});

test('リソースポリシーの呼び出し元を参照からみなしたときは、推定にする', () => {
  assert.deepEqual(queuePolicyOf('{ Effect = "Allow", Action = "sqs:SendMessage", Resource = [aws_sqs_queue.q.arn, aws_sns_topic.t.arn] },'), [['aws_sns_topic.t', 'aws_sqs_queue.q', 'inferred']]);
});

function bucketGrantBasis(statements) {
  const code = ['resource "aws_iam_role_policy" "p" {', '  policy = jsonencode({ Statement = [', ...statements, '  ] })', '}'].join('\n');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r'), policy: refs('aws_s3_bucket.b.arn', 'aws_s3_bucket.b') }),
      ],
    },
    planned: [val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' }), val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }), val('aws_iam_role_policy.p', 'aws_iam_role_policy')],
    changes: [{ address: 'aws_iam_role_policy.p', change: { after_unknown: { policy: true } } }],
  });
  return relationsOf(extractFacts(plan, { 'aws_iam_role_policy.p': { file: 'main.tf', line: 1, code } }), 'grant').find((g) => g.to === 'aws_s3_bucket.b')?.basis;
}

test('値が未確定のポリシーでも、Resource が ARN そのものなら対象は確か', () => {
  assert.equal(bucketGrantBasis(['{ Effect = "Allow", Action = ["s3:GetObject"], Resource = aws_s3_bucket.b.arn },']), 'resolved');
  assert.equal(bucketGrantBasis(['{ Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.b.arn}/*" },']), 'resolved');
  assert.equal(bucketGrantBasis(['{ Effect = "Allow", Action = ["s3:GetObject"], Resource = [aws_s3_bucket.b.arn, "x"] },']), 'resolved');
});

test('値が未確定のポリシーで、対象が ARN そのものでなければ推定のまま', () => {
  const inString = '{ Effect = "Allow", Action = ["ssm:GetParameter"], Resource = "arn:aws:ssm:*:*:parameter/${aws_s3_bucket.b.bucket}" },';
  const inCondition = '{ Effect = "Allow", Action = ["sns:Publish"], Resource = "*", Condition = { ArnEquals = { "aws:SourceArn" = aws_s3_bucket.b.arn } } },';
  const denied = '{ Effect = "Deny", Action = ["s3:GetObject"], Resource = aws_s3_bucket.b.arn },';
  assert.equal(bucketGrantBasis([inString]), 'inferred');
  assert.equal(bucketGrantBasis([inCondition]), 'inferred');
  assert.equal(bucketGrantBasis([denied]), undefined, 'Deny の文は許可にしない');
  assert.equal(bucketGrantBasis([denied, '{ Effect = "Allow", Action = ["s3:GetObject"], Resource = aws_s3_bucket.b.arn },']), 'inferred', 'Deny に打ち消されるかもしれない');
});

test('ロールの設定欄のマネージドポリシーは、ARN が未確定の自作ポリシーを名前で出す', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_policy.p', 'aws_iam_policy'),
        cfg('aws_iam_role_policy_attachment.a', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.r.name', 'aws_iam_role.r'), policy_arn: refs('aws_iam_policy.p.arn', 'aws_iam_policy.p') }),
        cfg('aws_iam_role_policy_attachment.m', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.r.name', 'aws_iam_role.r'), policy_arn: { constant_value: 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess' } }),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_policy.p', 'aws_iam_policy', { name: 'sqs-read-write' }),
      val('aws_iam_role_policy_attachment.a', 'aws_iam_role_policy_attachment'),
      val('aws_iam_role_policy_attachment.m', 'aws_iam_role_policy_attachment', { policy_arn: 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess' }),
    ],
  });
  const role = buildModel(plan).nodes.find((n) => n.id === 'aws_iam_role.r');
  const row = role.settings.find((s) => s.label === 'マネージドポリシー');
  assert.equal(row.value, 'sqs-read-write, arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess');
});

test('Lambda の実行許可（aws_lambda_permission）から、誰が呼べるかを読む', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_lambda_function.f', 'aws_lambda_function'),
        cfg('aws_sns_topic.t', 'aws_sns_topic'),
        cfg('aws_lambda_permission.p', 'aws_lambda_permission', { function_name: refs('aws_lambda_function.f.function_name', 'aws_lambda_function.f'), source_arn: refs('aws_sns_topic.t.arn', 'aws_sns_topic.t') }),
      ],
    },
    planned: [val('aws_lambda_function.f', 'aws_lambda_function'), val('aws_sns_topic.t', 'aws_sns_topic'), val('aws_lambda_permission.p', 'aws_lambda_permission', { principal: 'sns.amazonaws.com', action: 'lambda:InvokeFunction' })],
  });
  assert.deepEqual(pairsOf(extractFacts(plan), 'resource-policy'), ['aws_sns_topic.t -> aws_lambda_function.f']);
});

test('API Gateway の統合、SNS のサブスクリプション、EventBridge のターゲットを流れにする', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_apigatewayv2_api.api', 'aws_apigatewayv2_api'),
        cfg('aws_lambda_function.f', 'aws_lambda_function'),
        cfg('aws_apigatewayv2_integration.i', 'aws_apigatewayv2_integration', { api_id: refs('aws_apigatewayv2_api.api.id', 'aws_apigatewayv2_api.api'), integration_uri: refs('aws_lambda_function.f.invoke_arn', 'aws_lambda_function.f') }),
        cfg('aws_sns_topic.t', 'aws_sns_topic'),
        cfg('aws_sns_topic_subscription.s', 'aws_sns_topic_subscription', { topic_arn: refs('aws_sns_topic.t.arn', 'aws_sns_topic.t'), endpoint: refs('aws_lambda_function.f.arn', 'aws_lambda_function.f') }),
        cfg('aws_cloudwatch_event_rule.r', 'aws_cloudwatch_event_rule'),
        cfg('aws_cloudwatch_event_target.et', 'aws_cloudwatch_event_target', { rule: refs('aws_cloudwatch_event_rule.r.name', 'aws_cloudwatch_event_rule.r'), arn: refs('aws_sns_topic.t.arn', 'aws_sns_topic.t') }),
      ],
    },
    planned: ['aws_apigatewayv2_api.api', 'aws_lambda_function.f', 'aws_apigatewayv2_integration.i', 'aws_sns_topic.t', 'aws_sns_topic_subscription.s', 'aws_cloudwatch_event_rule.r', 'aws_cloudwatch_event_target.et'].map((a) =>
      val(a, a.split('.')[0], a.includes('subscription') ? { protocol: 'lambda' } : {}),
    ),
  });
  const edges = pairsOf(extractFacts(plan), 'flow');
  assert.ok(edges.includes('internet -> aws_apigatewayv2_api.api'));
  assert.ok(edges.includes('aws_apigatewayv2_api.api -> aws_lambda_function.f'));
  assert.ok(edges.includes('aws_sns_topic.t -> aws_lambda_function.f'));
  assert.ok(edges.includes('aws_cloudwatch_event_rule.r -> aws_sns_topic.t'));
});

test('EventBridge Scheduler のユニバーサルターゲットは、input に書いた名前や参照から呼び出し先を探す', () => {
  const universal = (address, action, input, inputRefs = []) =>
    [
      cfg(address, 'aws_scheduler_schedule', { target: [{ arn: { constant_value: `arn:aws:scheduler:::aws-sdk:${action}` }, input: inputRefs.length ? refs(...inputRefs) : { constant_value: input } }] }),
      val(address, 'aws_scheduler_schedule', { schedule_expression: 'cron(0 9 * * ? *)', target: [{ arn: `arn:aws:scheduler:::aws-sdk:${action}`, input }] }),
    ];
  const stopDb = universal('aws_scheduler_schedule.stop_db', 'rds:stopDBInstance', JSON.stringify({ DbInstanceIdentifier: 'main-db' }));
  const scaleIn = universal('aws_scheduler_schedule.scale_in', 'ecs:updateService', JSON.stringify({ Cluster: 'c', Service: 'api', DesiredCount: 0 }));
  const stopEc2 = universal('aws_scheduler_schedule.stop_ec2', 'ec2:stopInstances', undefined, ['aws_instance.bastion.id', 'aws_instance.bastion']);
  const plan = makePlan({
    root: { resources: [cfg('aws_db_instance.d', 'aws_db_instance'), cfg('aws_ecs_service.s', 'aws_ecs_service'), cfg('aws_instance.bastion', 'aws_instance'), stopDb[0], scaleIn[0], stopEc2[0]] },
    planned: [val('aws_db_instance.d', 'aws_db_instance', { identifier: 'main-db' }), val('aws_ecs_service.s', 'aws_ecs_service', { name: 'api' }), val('aws_instance.bastion', 'aws_instance'), stopDb[1], scaleIn[1], stopEc2[1]],
  });
  const flows = relationsOf(extractFacts(plan), 'flow');
  const edges = flows.map((r) => `${r.from} -> ${r.to}`);
  assert.ok(edges.includes('aws_scheduler_schedule.stop_db -> aws_db_instance.d'));
  assert.ok(edges.includes('aws_scheduler_schedule.scale_in -> aws_ecs_service.s'));
  assert.ok(edges.includes('aws_scheduler_schedule.stop_ec2 -> aws_instance.bastion'));
  assert.match(flows.find((r) => r.from === 'aws_scheduler_schedule.stop_db').detail.label, /rds:stopDBInstance/);
});

test('Step Functions の定義に文字列で書いた Lambda の ARN（:$LATEST 付き）をタスクの流れにする', () => {
  const definition = JSON.stringify({
    StartAt: 'Compress',
    States: { Compress: { Type: 'Task', Resource: 'arn:aws:states:::lambda:invoke', Parameters: { FunctionName: 'arn:aws:lambda:ap-northeast-1:123456789012:function:compress-stg:$LATEST' }, End: true } },
  });
  const plan = makePlan({
    root: { resources: [cfg('aws_lambda_function.compress', 'aws_lambda_function'), cfg('aws_lambda_function.other', 'aws_lambda_function'), cfg('aws_sfn_state_machine.sm', 'aws_sfn_state_machine')] },
    planned: [
      val('aws_lambda_function.compress', 'aws_lambda_function', { function_name: 'compress-stg' }),
      val('aws_lambda_function.other', 'aws_lambda_function', { function_name: 'compress-stg-v2' }),
      val('aws_sfn_state_machine.sm', 'aws_sfn_state_machine', { name: 'sm', definition }),
    ],
  });
  const edges = pairsOf(extractFacts(plan), 'flow');
  assert.ok(edges.includes('aws_sfn_state_machine.sm -> aws_lambda_function.compress'));
  assert.ok(!edges.includes('aws_sfn_state_machine.sm -> aws_lambda_function.other'));
});

test('jsonencode に未確定の値が混ざって plan で読めないときは、ソースの文字列（${} はワイルドカード）から推定する', () => {
  const sfnCode = [
    'resource "aws_sfn_state_machine" "sm" {',
    '  name = "sm-${var.env}"',
    '  definition = jsonencode({',
    '    States = { Compress = { Parameters = {',
    '      FunctionName = "arn:aws:lambda:ap-northeast-1:${var.account}:function:compress-${var.env}:$LATEST"',
    '      SecurityGroups = [var.sg_id]',
    '    } } }',
    '  })',
    '}',
  ].join('\n');
  const schedCode = [
    'resource "aws_scheduler_schedule" "scale_in" {',
    '  name = "scale-in-api-${var.env}"',
    '  target {',
    '    arn = "arn:aws:scheduler:::aws-sdk:ecs:updateService"',
    '    input = jsonencode({',
    '      Cluster = var.cluster_arn',
    '      Service = "api-${var.env}"',
    '    })',
    '  }',
    '}',
  ].join('\n');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_lambda_function.compress', 'aws_lambda_function'),
        cfg('aws_lambda_function.notify', 'aws_lambda_function'),
        cfg('aws_ecs_service.api', 'aws_ecs_service'),
        cfg('aws_lambda_function.api', 'aws_lambda_function'),
        cfg('aws_sfn_state_machine.sm', 'aws_sfn_state_machine'),
        cfg('aws_scheduler_schedule.scale_in', 'aws_scheduler_schedule', { target: [{ arn: { constant_value: 'arn:aws:scheduler:::aws-sdk:ecs:updateService' } }] }),
      ],
    },
    planned: [
      val('aws_lambda_function.compress', 'aws_lambda_function', { function_name: 'compress-stg' }),
      val('aws_lambda_function.notify', 'aws_lambda_function', { function_name: 'notify-stg' }),
      val('aws_ecs_service.api', 'aws_ecs_service', { name: 'api-stg' }),
      val('aws_lambda_function.api', 'aws_lambda_function', { function_name: 'api-stg' }),
      val('aws_sfn_state_machine.sm', 'aws_sfn_state_machine', { name: 'sm-stg' }),
      val('aws_scheduler_schedule.scale_in', 'aws_scheduler_schedule', { name: 'scale-in-api-stg', target: [{ arn: 'arn:aws:scheduler:::aws-sdk:ecs:updateService' }] }),
    ],
    changes: [
      { address: 'aws_sfn_state_machine.sm', change: { after_unknown: { definition: true } } },
      { address: 'aws_scheduler_schedule.scale_in', change: { after_unknown: { target: [{ input: true }] } } },
    ],
  });
  const sources = {
    'aws_sfn_state_machine.sm': { file: 'main.tf', line: 1, code: sfnCode },
    'aws_scheduler_schedule.scale_in': { file: 'main.tf', line: 20, code: schedCode },
  };
  const flows = relationsOf(extractFacts(plan, sources), 'flow');
  const edges = flows.map((r) => `${r.from} -> ${r.to}`);
  assert.ok(edges.includes('aws_sfn_state_machine.sm -> aws_lambda_function.compress'));
  assert.ok(!edges.includes('aws_sfn_state_machine.sm -> aws_lambda_function.notify'));
  assert.ok(edges.includes('aws_scheduler_schedule.scale_in -> aws_ecs_service.api'));
  assert.ok(!edges.includes('aws_scheduler_schedule.scale_in -> aws_lambda_function.api'));
  assert.ok(flows.find((r) => r.to === 'aws_lambda_function.compress').evidence.some((ev) => /推定/.test(ev.text)));
});

test('ログのパイプライン: Lambda のロググループのサブスクリプション → Firehose（変換 Lambda）→ S3', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_lambda_function.api', 'aws_lambda_function'),
        cfg('aws_lambda_function.transformer', 'aws_lambda_function'),
        cfg('aws_s3_bucket.audit', 'aws_s3_bucket'),
        cfg('aws_cloudwatch_log_group.api', 'aws_cloudwatch_log_group'),
        cfg('aws_kinesis_firehose_delivery_stream.f', 'aws_kinesis_firehose_delivery_stream', {
          extended_s3_configuration: [{
            bucket_arn: refs('aws_s3_bucket.audit.arn', 'aws_s3_bucket.audit'),
            processing_configuration: [{ processors: [{ parameters: [{ parameter_value: refs('aws_lambda_function.transformer.arn', 'aws_lambda_function.transformer') }] }] }],
          }],
        }),
        cfg('aws_cloudwatch_log_subscription_filter.audit', 'aws_cloudwatch_log_subscription_filter', {
          log_group_name: refs('aws_cloudwatch_log_group.api.name', 'aws_cloudwatch_log_group.api'),
          destination_arn: refs('aws_kinesis_firehose_delivery_stream.f.arn', 'aws_kinesis_firehose_delivery_stream.f'),
        }),
      ],
    },
    planned: [
      val('aws_lambda_function.api', 'aws_lambda_function', { function_name: 'api-stg' }),
      val('aws_lambda_function.transformer', 'aws_lambda_function', { function_name: 'transformer-stg' }),
      val('aws_s3_bucket.audit', 'aws_s3_bucket', { bucket: 'audit' }),
      val('aws_cloudwatch_log_group.api', 'aws_cloudwatch_log_group', { name: '/aws/lambda/api-stg' }),
      val('aws_kinesis_firehose_delivery_stream.f', 'aws_kinesis_firehose_delivery_stream', { name: 'f' }),
      val('aws_cloudwatch_log_subscription_filter.audit', 'aws_cloudwatch_log_subscription_filter', { filter_pattern: 'audit_log' }),
    ],
  });
  const edges = pairsOf(extractFacts(plan), 'flow');
  assert.ok(edges.includes('aws_lambda_function.api -> aws_kinesis_firehose_delivery_stream.f'));
  assert.ok(edges.includes('aws_kinesis_firehose_delivery_stream.f -> aws_lambda_function.transformer'));
  assert.ok(edges.includes('aws_kinesis_firehose_delivery_stream.f -> aws_s3_bucket.audit'));
});

test('コンテナイメージ: ECR → タスク定義 → サービスの順に届き、依存の線にはしない', () => {
  const ecrUrl = (name) => refs(`aws_ecr_repository.${name}.repository_url`, `aws_ecr_repository.${name}`);
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_ecr_repository.fn', 'aws_ecr_repository'),
        cfg('aws_ecr_repository.api', 'aws_ecr_repository'),
        cfg('aws_ecr_repository.migrator', 'aws_ecr_repository'),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', { image_uri: ecrUrl('fn') }),
        cfg('aws_ecs_task_definition.api', 'aws_ecs_task_definition', { container_definitions: ecrUrl('api') }),
        cfg('aws_ecs_task_definition.migrator', 'aws_ecs_task_definition', { container_definitions: ecrUrl('migrator') }),
        cfg('aws_ecs_service.api', 'aws_ecs_service', { task_definition: refs('aws_ecs_task_definition.api.arn', 'aws_ecs_task_definition.api') }),
        cfg('aws_sfn_state_machine.sm', 'aws_sfn_state_machine'),
      ],
    },
    planned: [
      val('aws_ecr_repository.fn', 'aws_ecr_repository', { name: 'fn' }),
      val('aws_ecr_repository.api', 'aws_ecr_repository', { name: 'api' }),
      val('aws_ecr_repository.migrator', 'aws_ecr_repository', { name: 'migrator' }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
      val('aws_ecs_task_definition.api', 'aws_ecs_task_definition', { family: 'api-stg' }),
      val('aws_ecs_task_definition.migrator', 'aws_ecs_task_definition', { family: 'migrator-stg' }),
      val('aws_ecs_service.api', 'aws_ecs_service', { name: 'api' }),
      val('aws_sfn_state_machine.sm', 'aws_sfn_state_machine', {
        name: 'sm',
        definition: JSON.stringify({ States: { Run: { Resource: 'arn:aws:states:::ecs:runTask.sync', Parameters: { TaskDefinition: 'arn:aws:ecs:ap-northeast-1:123456789012:task-definition/migrator-stg' } } } }),
      }),
    ],
  });
  const facts = extractFacts(plan);
  const isNode = (id) => facts.resources.find((r) => r.id === id).node;
  assert.equal(isNode('aws_ecs_task_definition.api'), false);
  assert.equal(isNode('aws_ecs_task_definition.migrator'), true);
  const edges = pairsOf(facts, 'flow');
  assert.ok(!edges.some((e) => e.endsWith('aws_ecr_repository.api')), 'イメージの取得が依存の線になっている');
  assert.ok(edges.includes('aws_sfn_state_machine.sm -> aws_ecs_task_definition.migrator'));
  const model = deriveModel(facts);
  const deploy = model.views.deploy.edges.map((e) => `${e.source} -> ${e.target}`);
  assert.ok(deploy.includes('aws_ecr_repository.fn -> aws_lambda_function.fn'));
  assert.ok(deploy.includes('aws_ecr_repository.api -> aws_ecs_task_definition.api'));
  assert.ok(deploy.includes('aws_ecs_task_definition.api -> aws_ecs_service.api'));
  assert.ok(deploy.includes('aws_ecr_repository.migrator -> aws_ecs_task_definition.migrator'));
  assert.ok(!model.views.unified.nodes.includes('aws_ecs_task_definition.api'));
  assert.ok(!model.views.unified.nodes.includes('aws_ecr_repository.api'));
  assert.ok(model.views.unified.nodes.includes('aws_ecs_task_definition.migrator'));
  assert.ok(model.views.index.nodes.includes('aws_ecs_task_definition.api'));
  assert.ok(model.nodes.find((n) => n.id === 'aws_lambda_function.fn').unresolvedReferences === undefined);
});

test('S3 のイベント通知の bucket が参照ではなくバケット名の文字列でも、名前でバケットを探す', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_s3_bucket.media', 'aws_s3_bucket'),
        cfg('aws_lambda_function.invoker', 'aws_lambda_function'),
        cfg('aws_s3_bucket_notification.n', 'aws_s3_bucket_notification', {
          bucket: refs('var.trigger_bucket_name'),
          lambda_function: [{ lambda_function_arn: refs('aws_lambda_function.invoker.arn', 'aws_lambda_function.invoker') }],
        }),
      ],
    },
    planned: [
      val('aws_s3_bucket.media', 'aws_s3_bucket', { bucket: 'media-stg' }),
      val('aws_lambda_function.invoker', 'aws_lambda_function', { function_name: 'invoker' }),
      val('aws_s3_bucket_notification.n', 'aws_s3_bucket_notification', { bucket: 'media-stg', lambda_function: [{ events: ['s3:ObjectCreated:*'] }] }),
    ],
  });
  assert.ok(pairsOf(extractFacts(plan), 'flow').includes('aws_s3_bucket.media -> aws_lambda_function.invoker'));
});

test('Resource:* の許可でも、接続先を環境変数で参照していれば「参照あり」の推定線にする（参照が無ければ線にしない）', () => {
  const smArn = 'arn:aws:states:ap-northeast-1:123456789012:stateMachine:media-stg';
  const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: ['states:StartExecution', 'sqs:SendMessage'], Resource: '*' }] });
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r') }),
        cfg('aws_lambda_function.invoker', 'aws_lambda_function', { role: refs('aws_iam_role.r.arn', 'aws_iam_role.r') }),
        cfg('aws_iam_role.other', 'aws_iam_role'),
        cfg('aws_iam_role_policy.other', 'aws_iam_role_policy', { role: refs('aws_iam_role.other.id', 'aws_iam_role.other') }),
        cfg('aws_lambda_function.other', 'aws_lambda_function', { role: refs('aws_iam_role.other.arn', 'aws_iam_role.other') }),
        cfg('aws_sfn_state_machine.sm', 'aws_sfn_state_machine'),
        cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_role_policy.p', 'aws_iam_role_policy', { policy }),
      val('aws_lambda_function.invoker', 'aws_lambda_function', { function_name: 'invoker', environment: [{ variables: { STATE_MACHINE_ARN: smArn } }] }),
      val('aws_iam_role.other', 'aws_iam_role', { name: 'other' }),
      val('aws_iam_role_policy.other', 'aws_iam_role_policy', { policy }),
      val('aws_lambda_function.other', 'aws_lambda_function', { function_name: 'other' }),
      val('aws_sfn_state_machine.sm', 'aws_sfn_state_machine', { name: 'media-stg', arn: smArn }),
      val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'q' }),
    ],
  });
  const data = buildModel(plan).views.data.edges;
  const toSm = data.find((e) => e.source === 'aws_lambda_function.invoker' && e.target === 'aws_sfn_state_machine.sm');
  assert.ok(toSm, 'invoker -> sm');
  assert.equal(toSm.basis, 'resolved');
  assert.ok(!edgesOf(data).includes('aws_lambda_function.invoker -> aws_sqs_queue.q'));
  assert.ok(!edgesOf(data).includes('aws_lambda_function.other -> aws_sfn_state_machine.sm'));
});

test('ロールを使う側: Scheduler の target.role_arn と、データソースで最新のタスク定義を引く ECS サービス', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.task', 'aws_iam_role'),
        cfg('aws_iam_role.sched', 'aws_iam_role'),
        cfg('aws_ecs_task_definition.api', 'aws_ecs_task_definition', { task_role_arn: refs('aws_iam_role.task.arn', 'aws_iam_role.task') }),
        { ...cfg('data.aws_ecs_task_definition.latest', 'aws_ecs_task_definition'), mode: 'data' },
        cfg('aws_ecs_service.api', 'aws_ecs_service', { task_definition: refs('data.aws_ecs_task_definition.latest.arn', 'data.aws_ecs_task_definition.latest') }),
        cfg('aws_scheduler_schedule.s', 'aws_scheduler_schedule', { target: [{ role_arn: refs('aws_iam_role.sched.arn', 'aws_iam_role.sched') }] }),
      ],
    },
    planned: [
      val('aws_iam_role.task', 'aws_iam_role', { name: 'task' }),
      val('aws_iam_role.sched', 'aws_iam_role', { name: 'sched' }),
      val('aws_ecs_task_definition.api', 'aws_ecs_task_definition', { family: 'api-stg' }),
      { ...val('data.aws_ecs_task_definition.latest', 'aws_ecs_task_definition', { task_definition: 'api-stg' }), mode: 'data' },
      val('aws_ecs_service.api', 'aws_ecs_service', { name: 'api' }),
      val('aws_scheduler_schedule.s', 'aws_scheduler_schedule', { name: 's' }),
    ],
  });
  const bindings = pairsOf(extractFacts(plan), 'runs-as');
  assert.ok(bindings.includes('aws_ecs_service.api -> aws_iam_role.task'));
  assert.ok(bindings.includes('aws_scheduler_schedule.s -> aws_iam_role.sched'));
});


test('経路の事実が無いサブネットは、名前が似ていてもまとめない', () => {
  const vpcRef = refs('aws_vpc.v.id', 'aws_vpc.v');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_vpc.v', 'aws_vpc'),
        cfg('aws_subnet.private_1a', 'aws_subnet', { vpc_id: vpcRef }),
        cfg('aws_subnet.private_1c', 'aws_subnet', { vpc_id: vpcRef }),
        cfg('aws_subnet.db', 'aws_subnet', { vpc_id: vpcRef }),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', { vpc_config: [{ subnet_ids: refs('aws_subnet.private_1a.id', 'aws_subnet.private_1a', 'aws_subnet.private_1c.id', 'aws_subnet.private_1c') }] }),
      ],
    },
    planned: [
      val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
      val('aws_subnet.private_1a', 'aws_subnet', { cidr_block: '10.0.1.0/24', availability_zone: 'ap-northeast-1a' }),
      val('aws_subnet.private_1c', 'aws_subnet', { cidr_block: '10.0.2.0/24', availability_zone: 'ap-northeast-1c' }),
      val('aws_subnet.db', 'aws_subnet', { cidr_block: '10.0.3.0/24' }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
    ],
  });
  const { parents } = buildModel(plan).views.network;
  assert.equal(parents['aws_lambda_function.fn'], 'aws_vpc.v');
  assert.equal(parents['tier:aws_vpc.v:aws_subnet.private_1a'], 'aws_vpc.v');
  assert.equal(parents['tier:aws_vpc.v:aws_subnet.private_1c'], 'aws_vpc.v');
});

test('NAT インスタンス: network_interface_id へのルートと、NAT インスタンスから IGW へ出ていく線', () => {
  const vpcRef = refs('aws_vpc.v.id', 'aws_vpc.v');
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_vpc.v', 'aws_vpc'),
        cfg('aws_internet_gateway.igw', 'aws_internet_gateway', { vpc_id: vpcRef }),
        cfg('aws_subnet.pub', 'aws_subnet', { vpc_id: vpcRef }),
        cfg('aws_subnet.priv', 'aws_subnet', { vpc_id: vpcRef }),
        cfg('aws_instance.nat', 'aws_instance', { subnet_id: refs('aws_subnet.pub.id', 'aws_subnet.pub') }),
        cfg('aws_route_table.pub', 'aws_route_table', { vpc_id: vpcRef, route: [{ cidr_block: { constant_value: '0.0.0.0/0' }, gateway_id: refs('aws_internet_gateway.igw.id', 'aws_internet_gateway.igw') }] }),
        cfg('aws_route_table.priv', 'aws_route_table', { vpc_id: vpcRef, route: [{ cidr_block: { constant_value: '0.0.0.0/0' }, network_interface_id: refs('aws_instance.nat.primary_network_interface_id', 'aws_instance.nat') }] }),
        cfg('aws_route_table_association.pub', 'aws_route_table_association', { subnet_id: refs('aws_subnet.pub.id', 'aws_subnet.pub'), route_table_id: refs('aws_route_table.pub.id', 'aws_route_table.pub') }),
        cfg('aws_route_table_association.priv', 'aws_route_table_association', { subnet_id: refs('aws_subnet.priv.id', 'aws_subnet.priv'), route_table_id: refs('aws_route_table.priv.id', 'aws_route_table.priv') }),
      ],
    },
    planned: [
      val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
      val('aws_internet_gateway.igw', 'aws_internet_gateway'),
      val('aws_subnet.pub', 'aws_subnet', { cidr_block: '10.0.1.0/24' }),
      val('aws_subnet.priv', 'aws_subnet', { cidr_block: '10.0.2.0/24' }),
      val('aws_instance.nat', 'aws_instance'),
      val('aws_route_table.pub', 'aws_route_table'),
      val('aws_route_table.priv', 'aws_route_table'),
      val('aws_route_table_association.pub', 'aws_route_table_association'),
      val('aws_route_table_association.priv', 'aws_route_table_association'),
    ],
  });
  const edges = edgesOf(buildModel(plan).views.network.edges);
  assert.ok(edges.includes('tier:aws_vpc.v:none -> aws_instance.nat'));
  assert.ok(edges.includes('aws_instance.nat -> aws_internet_gateway.igw'));
});

test('AWS Batch: ジョブキュー → 実行環境の流れと、実行環境の SG から DB への通信', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_vpc.v', 'aws_vpc'),
        cfg('aws_security_group.batch', 'aws_security_group', { vpc_id: refs('aws_vpc.v.id', 'aws_vpc.v') }),
        cfg('aws_security_group.db', 'aws_security_group', { vpc_id: refs('aws_vpc.v.id', 'aws_vpc.v') }),
        cfg('aws_vpc_security_group_ingress_rule.db', 'aws_vpc_security_group_ingress_rule', { security_group_id: refs('aws_security_group.db.id', 'aws_security_group.db'), referenced_security_group_id: refs('aws_security_group.batch.id', 'aws_security_group.batch') }),
        cfg('aws_db_instance.d', 'aws_db_instance', { vpc_security_group_ids: refs('aws_security_group.db.id', 'aws_security_group.db') }),
        cfg('aws_batch_compute_environment.fargate', 'aws_batch_compute_environment', { compute_resources: [{ security_group_ids: refs('aws_security_group.batch.id', 'aws_security_group.batch') }] }),
        cfg('aws_batch_job_queue.q', 'aws_batch_job_queue', { compute_environment_order: [{ compute_environment: refs('aws_batch_compute_environment.fargate.arn', 'aws_batch_compute_environment.fargate') }] }),
      ],
    },
    planned: [
      val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
      val('aws_security_group.batch', 'aws_security_group'),
      val('aws_security_group.db', 'aws_security_group'),
      val('aws_vpc_security_group_ingress_rule.db', 'aws_vpc_security_group_ingress_rule', { ip_protocol: 'tcp', from_port: 5432, to_port: 5432 }),
      val('aws_db_instance.d', 'aws_db_instance', { identifier: 'd' }),
      val('aws_batch_compute_environment.fargate', 'aws_batch_compute_environment', { name: 'fargate' }),
      val('aws_batch_job_queue.q', 'aws_batch_job_queue', { name: 'q' }),
    ],
    changes: [{ address: 'aws_vpc_security_group_ingress_rule.db', change: { after_unknown: { referenced_security_group_id: true } } }],
  });
  const model = buildModel(plan);
  assert.ok(edgesOf(model.views.data.edges).includes('aws_batch_job_queue.q -> aws_batch_compute_environment.fargate'));
  assert.ok(edgesOf(model.views.network.edges).includes('aws_batch_compute_environment.fargate -> aws_db_instance.d'));
});

function sgPlan(extraRoot = [], extraPlanned = []) {
  return makePlan({
    root: {
      resources: [
        cfg('aws_vpc.v', 'aws_vpc'),
        cfg('aws_subnet.app', 'aws_subnet', { vpc_id: refs('aws_vpc.v.id', 'aws_vpc.v') }),
        cfg('aws_security_group.app', 'aws_security_group', { vpc_id: refs('aws_vpc.v.id', 'aws_vpc.v') }),
        cfg('aws_security_group.db', 'aws_security_group', { vpc_id: refs('aws_vpc.v.id', 'aws_vpc.v'), ingress: refs('aws_security_group.app.id', 'aws_security_group.app') }),
        cfg('aws_instance.app', 'aws_instance', { subnet_id: refs('aws_subnet.app.id', 'aws_subnet.app'), vpc_security_group_ids: refs('aws_security_group.app.id', 'aws_security_group.app') }),
        cfg('aws_db_instance.db', 'aws_db_instance', { vpc_security_group_ids: refs('aws_security_group.db.id', 'aws_security_group.db') }),
        ...extraRoot,
      ],
    },
    planned: [
      val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
      val('aws_subnet.app', 'aws_subnet', { cidr_block: '10.0.1.0/24', tags: { Tier: 'app' } }),
      val('aws_security_group.app', 'aws_security_group'),
      val('aws_security_group.db', 'aws_security_group', {
        ingress: [
          { protocol: 'tcp', from_port: 5432, to_port: 5432, cidr_blocks: [], security_groups: [] },
          { protocol: 'tcp', from_port: 3306, to_port: 3306, cidr_blocks: ['10.0.1.0/24'], security_groups: [] },
        ],
      }),
      val('aws_instance.app', 'aws_instance'),
      val('aws_db_instance.db', 'aws_db_instance', { identifier: 'db' }),
      ...extraPlanned,
    ],
    changes: [{ address: 'aws_security_group.db', change: { after_unknown: { ingress: [{ security_groups: true }, {}] } } }],
  });
}

test('aws_security_group の中の ingress ブロック（inline のルール）を読む', () => {
  const model = buildModel(sgPlan());
  assert.ok(edgesOf(model.views.network.edges).includes('aws_instance.app -> aws_db_instance.db'));
});

test('CIDR で許可したルールは、その CIDR を含むサブネット層からの通信にする', () => {
  const model = buildModel(sgPlan());
  const edge = model.views.network.edges.find((e) => e.target === 'aws_db_instance.db' && e.source === 'tier:aws_vpc.v:aws_subnet.app');
  assert.equal(edge?.label, 'tcp/3306');
});

test('参照先に SG が出てきても、plan の値が null と確定していれば SG からの許可にしない', () => {
  const rule = cfg('aws_vpc_security_group_ingress_rule.r', 'aws_vpc_security_group_ingress_rule', {
    security_group_id: refs('aws_security_group.db.id', 'aws_security_group.db'),
    referenced_security_group_id: refs('aws_security_group.app.id', 'aws_security_group.app'),
  });
  const ruleValue = val('aws_vpc_security_group_ingress_rule.r', 'aws_vpc_security_group_ingress_rule', { referenced_security_group_id: null, cidr_ipv4: '192.168.0.0/16', ip_protocol: 'tcp', from_port: 22, to_port: 22 });
  const model = buildModel(sgPlan([rule], [ruleValue]));
  const ssh = model.views.network.edges.filter((e) => e.label?.includes('tcp/22'));
  assert.deepEqual(ssh.map((e) => e.source), ['cidr:192.168.0.0/16']);
});

test('依存: 権限だけ（接続先として参照していない）の相手には、依存の線を引かない（権限のレイヤーにある事実なので二重に描かない）', () => {
  const tableArn = 'arn:aws:dynamodb:ap-northeast-1:123456789012:table/t';
  const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: ['dynamodb:PutItem'], Resource: tableArn }] });
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r') }),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', { role: refs('aws_iam_role.r.arn', 'aws_iam_role.r') }),
        cfg('aws_dynamodb_table.t', 'aws_dynamodb_table'),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_role_policy.p', 'aws_iam_role_policy', { policy }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
      val('aws_dynamodb_table.t', 'aws_dynamodb_table', { name: 't', arn: tableArn }),
    ],
  });
  const { permission, data } = buildModel(plan).views;
  assert.ok(edgesOf(permission.edges).includes('aws_iam_role.r -> aws_dynamodb_table.t'), '権限の線はある');
  assert.ok(!data.edges.some((e) => e.target === 'aws_dynamodb_table.t' || e.source === 'aws_dynamodb_table.t'), '依存の線は引かない');
});

test('参照: 環境を表すデータソースや IAM ロールは依存にしない。Secret のバージョンとバケットポリシーは本体に付け替える', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_secretsmanager_secret.s', 'aws_secretsmanager_secret'),
        cfg('aws_secretsmanager_secret_version.v', 'aws_secretsmanager_secret_version', { secret_id: refs('aws_secretsmanager_secret.s.id', 'aws_secretsmanager_secret.s') }),
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
        cfg('aws_s3_bucket_policy.bp', 'aws_s3_bucket_policy', { bucket: refs('aws_s3_bucket.b.id', 'aws_s3_bucket.b') }),
        cfg('data.aws_region.current', 'aws_region', {}, { mode: 'data' }),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', {
          role: refs('aws_iam_role.r.arn', 'aws_iam_role.r'),
          environment: [
            {
              variables: refs(
                'data.aws_region.current.name',
                'data.aws_region.current',
                'aws_secretsmanager_secret_version.v.arn',
                'aws_secretsmanager_secret_version.v',
                'aws_s3_bucket_policy.bp.id',
                'aws_s3_bucket_policy.bp',
                'aws_iam_role.r.arn',
                'aws_iam_role.r',
              ),
            },
          ],
        }),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_secretsmanager_secret.s', 'aws_secretsmanager_secret', { name: 's' }),
      val('aws_secretsmanager_secret_version.v', 'aws_secretsmanager_secret_version', {}),
      val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' }),
      val('aws_s3_bucket_policy.bp', 'aws_s3_bucket_policy', {}),
      val('data.aws_region.current', 'aws_region', { name: 'ap-northeast-1' }, { mode: 'data' }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
    ],
  });
  const targets = extractFacts(plan)
    .relations.filter((r) => r.type === 'references' && r.from === 'aws_lambda_function.fn')
    .map((r) => r.to)
    .sort();
  assert.deepEqual(targets, ['aws_s3_bucket.b', 'aws_secretsmanager_secret.s']);
});

test('参照しているが個別の許可が見つからない相手は、理由を付けてノードに残す（全リソース許可 / 許可なし）', () => {
  const plan = makePlan({
    root: {
      resources: [
        cfg('aws_iam_role.r', 'aws_iam_role'),
        cfg('aws_iam_role_policy_attachment.s3ro', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.r.name', 'aws_iam_role.r') }),
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
        cfg('aws_dynamodb_table.t', 'aws_dynamodb_table'),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', {
          role: refs('aws_iam_role.r.arn', 'aws_iam_role.r'),
          environment: [{ variables: refs('aws_s3_bucket.b.bucket', 'aws_s3_bucket.b', 'aws_dynamodb_table.t.name', 'aws_dynamodb_table.t') }],
        }),
      ],
    },
    planned: [
      val('aws_iam_role.r', 'aws_iam_role', { name: 'r' }),
      val('aws_iam_role_policy_attachment.s3ro', 'aws_iam_role_policy_attachment', { policy_arn: 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess' }),
      val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' }),
      val('aws_dynamodb_table.t', 'aws_dynamodb_table', { name: 't' }),
      val('aws_lambda_function.fn', 'aws_lambda_function', { function_name: 'fn' }),
    ],
  });
  const model = buildModel(plan);
  const fn = model.nodes.find((n) => n.id === 'aws_lambda_function.fn');
  const byTarget = Object.fromEntries(fn.unresolvedReferences.map((u) => [u.target, u.reason]));
  assert.deepEqual(byTarget, { 'aws_s3_bucket.b': 'broad', 'aws_dynamodb_table.t': 'none' });
  assert.ok(model.views.unified.edges.some((e) => e.kind === 'allow-broad' && e.layer === 'permission' && e.source === 'aws_lambda_function.fn' && e.target === 'aws_s3_bucket.b'));
});

test('WAF の関連付けは、WAF から守る相手への線にする', () => {
  const plan = makePlan({
    root: { resources: [cfg('aws_wafv2_web_acl.w', 'aws_wafv2_web_acl'), cfg('aws_lb.a', 'aws_lb'), cfg('aws_wafv2_web_acl_association.x', 'aws_wafv2_web_acl_association', { web_acl_arn: refs('aws_wafv2_web_acl.w.arn', 'aws_wafv2_web_acl.w'), resource_arn: refs('aws_lb.a.arn', 'aws_lb.a') })] },
    planned: [val('aws_wafv2_web_acl.w', 'aws_wafv2_web_acl'), val('aws_lb.a', 'aws_lb', { load_balancer_type: 'application' }), val('aws_wafv2_web_acl_association.x', 'aws_wafv2_web_acl_association')],
  });
  const facts = extractFacts(plan);
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'aws_wafv2_web_acl.w' && r.to === 'aws_lb.a'));
  assert.deepEqual(facts.meta.unsupported, {});
});

test('API のルートごとの認証と、オーソライザーを設定に出す', () => {
  const route = (name, auth) => [cfg(`aws_apigatewayv2_route.${name}`, 'aws_apigatewayv2_route', { api_id: refs('aws_apigatewayv2_api.a.id', 'aws_apigatewayv2_api.a') }), val(`aws_apigatewayv2_route.${name}`, 'aws_apigatewayv2_route', { authorization_type: auth })];
  const routes = [route('x', 'JWT'), route('y', 'NONE'), route('z', 'NONE')];
  const plan = makePlan({
    root: { resources: [cfg('aws_apigatewayv2_api.a', 'aws_apigatewayv2_api'), cfg('aws_apigatewayv2_authorizer.c', 'aws_apigatewayv2_authorizer', { api_id: refs('aws_apigatewayv2_api.a.id', 'aws_apigatewayv2_api.a') }), ...routes.map((r) => r[0])] },
    planned: [val('aws_apigatewayv2_api.a', 'aws_apigatewayv2_api'), val('aws_apigatewayv2_authorizer.c', 'aws_apigatewayv2_authorizer', { name: 'cognito' }), ...routes.map((r) => r[1])],
  });
  const { settings } = extractFacts(plan).resources.find((r) => r.id === 'aws_apigatewayv2_api.a');
  assert.deepEqual(settings.map((s) => [s.label, s.value]), [['ルートの認証', 'JWT 1 / なし 2'], ['オーソライザー', 'cognito']]);
});

test('ECR のリポジトリポリシーは、別のアカウントもリソース側の許可にする', () => {
  const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::111122223333:root' }, Action: 'ecr:BatchGetImage' }] });
  const plan = makePlan({
    root: { resources: [cfg('aws_ecr_repository.r', 'aws_ecr_repository'), cfg('aws_ecr_repository_policy.p', 'aws_ecr_repository_policy', { repository: refs('aws_ecr_repository.r.name', 'aws_ecr_repository.r') })] },
    planned: [val('aws_ecr_repository.r', 'aws_ecr_repository'), val('aws_ecr_repository_policy.p', 'aws_ecr_repository_policy', { policy })],
  });
  const facts = extractFacts(plan);
  assert.deepEqual(facts.relations.filter((r) => r.type === 'resource-policy').map((r) => [r.from, r.to]), [['principal:arn:aws:iam::111122223333:root', 'aws_ecr_repository.r']]);
  assert.deepEqual(facts.meta.unsupported, {});
  const { rows } = deriveModel(facts).views.permission.table;
  assert.deepEqual(rows.map((r) => [r.sources[0].name, r.sources[0].kind, r.operations]), [['111122223333', 'AWS アカウント', ['読み取り']]]);
});

function egressPlan(egress) {
  const sgRef = (name) => refs(`aws_security_group.${name}.id`, `aws_security_group.${name}`);
  const instance = (name) => cfg(`aws_instance.${name}`, 'aws_instance', { vpc_security_group_ids: sgRef(name) });
  return makePlan({
    root: {
      resources: [
        cfg('aws_security_group.a', 'aws_security_group'), cfg('aws_security_group.b', 'aws_security_group'), cfg('aws_security_group.c', 'aws_security_group'), instance('a'), instance('b'),
        cfg('aws_vpc_security_group_ingress_rule.b', 'aws_vpc_security_group_ingress_rule', { security_group_id: sgRef('b'), referenced_security_group_id: sgRef('a') }),
        cfg('aws_vpc_security_group_egress_rule.a', 'aws_vpc_security_group_egress_rule', { security_group_id: sgRef('a'), ...(egress.to ? { referenced_security_group_id: sgRef(egress.to) } : {}) }),
      ],
    },
    planned: [
      ...['a', 'b', 'c'].map((n) => val(`aws_security_group.${n}`, 'aws_security_group')), val('aws_instance.a', 'aws_instance'), val('aws_instance.b', 'aws_instance'),
      val('aws_vpc_security_group_ingress_rule.b', 'aws_vpc_security_group_ingress_rule', { ip_protocol: 'tcp', from_port: 443, to_port: 443, referenced_security_group_id: 'sg-a' }),
      val('aws_vpc_security_group_egress_rule.a', 'aws_vpc_security_group_egress_rule', { ip_protocol: 'tcp', from_port: egress.port ?? 443, to_port: egress.port ?? 443, ...(egress.cidr ? { cidr_ipv4: egress.cidr } : { referenced_security_group_id: 'sg-x' }) }),
    ],
  });
}
const egressPairs = (plan, unread) => extractFacts(plan).relations.filter((r) => r.type === 'egress-blocked' && Boolean(r.detail.unread) === unread).map((r) => [r.from, r.to]);
const blocked = (plan) => egressPairs(plan, false);
const unreadBlocked = (plan) => egressPairs(plan, true);

test('送信先が別の SG だけなら、受信の許可があっても届かない組にする', () => {
  assert.deepEqual(blocked(egressPlan({ to: 'c' })), [['aws_instance.a', 'aws_instance.b']]);
});

test('相手の SG への送信があれば届く。ポートが違えば届かない', () => {
  assert.deepEqual(blocked(egressPlan({ to: 'b' })), []);
  assert.deepEqual(blocked(egressPlan({ to: 'b', port: 80 })), [['aws_instance.a', 'aws_instance.b']]);
});

test('CIDR の送信があれば、届かないとは言わない', () => {
  assert.deepEqual(blocked(egressPlan({ cidr: '10.0.0.0/8' })), []);
  assert.deepEqual(extractFacts(egressPlan({ cidr: '0.0.0.0/0' })).meta.unsupported, {});
});

test('送信の許可は設定欄に出し、届かない組は指摘にする', () => {
  const facts = extractFacts(egressPlan({ to: 'c' }));
  assert.ok(facts.relations.some((r) => r.type === 'firewall-egress' && r.from === 'aws_security_group.a' && r.to === 'aws_security_group.c'));
  const model = deriveModel(facts);
  assert.deepEqual(model.nodes.find((n) => n.id === 'aws_instance.a').settings.filter((s) => s.label === 'アウトバウンド').map((s) => s.value), ['c tcp/443']);
  const findings = evaluate(facts).filter((x) => x.rule === 'egress-blocked');
  assert.deepEqual(findings.map((x) => x.target), ['aws_instance.a']);
});

const SG = 'aws_security_group';
const sgRef = (n) => refs(`${SG}.${n}.id`, `${SG}.${n}`);
const pair = (address, type, expressions = {}, values = {}) => [cfg(address, type, expressions), val(address, type, values)];
const planOf = (...pairs) => makePlan({ root: { resources: pairs.map((p) => p[0]) }, planned: pairs.map((p) => p[1]) });
const sgs = (...names) => names.map((n) => pair(`${SG}.${n}`, SG, {}, { id: `sg-${n}` }));
const instance = (name, ...groups) => pair(`aws_instance.${name}`, 'aws_instance', { vpc_security_group_ids: refs(...groups.flatMap((g) => [`${SG}.${g}.id`, `${SG}.${g}`])) });
const INGRESS = 'aws_vpc_security_group_ingress_rule';
const EGRESS = 'aws_vpc_security_group_egress_rule';
const tcp443 = { ip_protocol: 'tcp', from_port: 443, to_port: 443 };
const ingressFromA = pair(`${INGRESS}.b`, INGRESS, { security_group_id: sgRef('b'), referenced_security_group_id: sgRef('a') }, { ...tcp443, referenced_security_group_id: 'sg-a' });
const egressTo = (name, from, to) => pair(`${EGRESS}.${name}`, EGRESS, { security_group_id: sgRef(from), referenced_security_group_id: sgRef(to) }, { ...tcp443, referenced_security_group_id: `sg-${to}` });

test('送信元のもう 1 つの SG が開いていれば、届かないとは言わない', () => {
  const open = pair(`${EGRESS}.d`, EGRESS, { security_group_id: sgRef('d') }, { ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b', 'c', 'd'), instance('x', 'a', 'd'), instance('y', 'b'), ingressFromA, egressTo('a', 'a', 'c'), open)), []);
});

test('宛先のもう 1 つの SG への送信があれば、届く', () => {
  assert.deepEqual(blocked(planOf(...sgs('a', 'b', 'e'), instance('x', 'a'), instance('y', 'b', 'e'), ingressFromA, egressTo('a', 'a', 'e'))), []);
});

test('宛先の SG を変数で書いても、ID の値で突き合わせる', () => {
  const rule = pair(`${EGRESS}.a`, EGRESS, { security_group_id: sgRef('a'), referenced_security_group_id: refs('var.b_id') }, { ...tcp443, referenced_security_group_id: 'sg-b' });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingressFromA, rule)), []);
});

test('宛先の SG が plan の外なら、読めないルールとして届かないと言わない', () => {
  const rule = pair(`${EGRESS}.a`, EGRESS, { security_group_id: sgRef('a'), referenced_security_group_id: refs('var.b_id') }, { ...tcp443, referenced_security_group_id: 'sg-outside' });
  const plan = planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingressFromA, rule);
  assert.deepEqual(blocked(plan), []);
  assert.deepEqual(unreadBlocked(plan), [['aws_instance.x', 'aws_instance.y']]);
});

test('付け先の読めない送信のルールがあれば、どの SG も閉じているとは言わない', () => {
  const rule = pair(`${EGRESS}.other`, EGRESS, { security_group_id: refs('var.a_id') }, { ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b', 'c'), instance('x', 'a'), instance('y', 'b'), ingressFromA, egressTo('a', 'a', 'c'), rule)), []);
});

test('送信元の SG の一部が plan の外なら、届かないと言わない', () => {
  const x = pair('aws_instance.x', 'aws_instance', { vpc_security_group_ids: { references: [`${SG}.a.id`, `${SG}.a`, 'var.extra'] } }, { vpc_security_group_ids: ['sg-a', 'sg-outside'] });
  const plan = planOf(...sgs('a', 'b', 'c'), x, instance('y', 'b'), ingressFromA, egressTo('a', 'a', 'c'));
  assert.deepEqual(blocked(plan), []);
  assert.deepEqual(unreadBlocked(plan), [['aws_instance.x', 'aws_instance.y']]);
});

test('番号で書いたプロトコルも名前と同じに読む', () => {
  const legacy = pair('aws_security_group_rule.e', 'aws_security_group_rule', { security_group_id: sgRef('a'), source_security_group_id: sgRef('b') }, { type: 'egress', protocol: '6', from_port: 443, to_port: 443, source_security_group_id: 'sg-b' });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingressFromA, legacy)), []);
});

test('self の送信ルールは、自分の SG への送信', () => {
  const sg = pair(`${SG}.a`, SG, {}, { id: 'sg-a', ingress: [{ protocol: 'tcp', from_port: 443, to_port: 443, self: true, cidr_blocks: [], security_groups: [] }], egress: [{ protocol: 'tcp', from_port: 443, to_port: 443, self: true, cidr_blocks: [], security_groups: [] }] });
  const facts = extractFacts(planOf(sg, instance('x', 'a'), instance('y', 'a')));
  assert.ok(facts.relations.some((r) => r.type === 'firewall-allow' && r.from === `${SG}.a` && r.to === `${SG}.a`));
  assert.deepEqual(facts.relations.filter((r) => r.type === 'egress-blocked'), []);
});

test('送信ルールの無い plan の SG は閉じている。ポートの合わない CIDR でも届かない', () => {
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingressFromA)), [['aws_instance.x', 'aws_instance.y']]);
  const web = pair(`${EGRESS}.a`, EGRESS, { security_group_id: sgRef('a') }, { ip_protocol: 'tcp', from_port: 80, to_port: 80, cidr_ipv4: '0.0.0.0/0' });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingressFromA, web)), [['aws_instance.x', 'aws_instance.y']]);
});

test('リソースポリシーの別アカウントの主体は、JSON でも文書でも同じ事実になる', () => {
  const account = 'arn:aws:iam::999988887777:root';
  const bucket = pair('aws_s3_bucket.b', 'aws_s3_bucket');
  const statement = { Effect: 'Allow', Principal: { AWS: account }, Action: 's3:*', Resource: '*' };
  const policy = pair('aws_s3_bucket_policy.p', 'aws_s3_bucket_policy', { bucket: refs('aws_s3_bucket.b.id', 'aws_s3_bucket.b') }, { policy: JSON.stringify({ Statement: [statement] }) });
  const callers = extractFacts(planOf(bucket, policy)).relations.filter((r) => r.type === 'resource-policy').map((r) => r.from);
  assert.deepEqual(callers, [`principal:${account}`]);
  const everyone = pair('aws_s3_bucket_policy.p', 'aws_s3_bucket_policy', { bucket: refs('aws_s3_bucket.b.id', 'aws_s3_bucket.b') }, { policy: JSON.stringify({ Statement: [{ ...statement, Principal: '*' }] }) });
  assert.deepEqual(extractFacts(planOf(bucket, everyone)).relations.filter((r) => r.type === 'resource-policy').map((r) => r.from), ['principal:*']);
});

test('送信の CIDR が相手のサブネットと重ならなければ届かない。重なれば届く', () => {
  const subnet = pair('aws_subnet.s', 'aws_subnet', {}, { cidr_block: '10.0.2.0/24' });
  const y = pair('aws_instance.y', 'aws_instance', { vpc_security_group_ids: sgRef('b'), subnet_id: refs('aws_subnet.s.id', 'aws_subnet.s') });
  const to = (cidr) => pair(`${EGRESS}.a`, EGRESS, { security_group_id: sgRef('a') }, { ...tcp443, cidr_ipv4: cidr });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), subnet, instance('x', 'a'), y, ingressFromA, to('172.16.0.0/12'))), [['aws_instance.x', 'aws_instance.y']]);
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), subnet, instance('x', 'a'), y, ingressFromA, to('10.0.0.0/8'))), []);
});

const roleWith = (document, attached = {}) => planOf(pair('aws_s3_bucket.b', 'aws_s3_bucket', {}, { bucket: 'b', arn: 'arn:aws:s3:::b' }), pair('aws_iam_role.r', 'aws_iam_role', {}, { name: 'r' }), pair('aws_iam_role_policy.p', 'aws_iam_role_policy', { role: refs('aws_iam_role.r.id', 'aws_iam_role.r'), ...attached }, { policy: JSON.stringify({ Statement: document }) }));

test('NotResource の許可は、除く対象を持つ全リソースへの許可になる', () => {
  const facts = extractFacts(roleWith([{ Effect: 'Allow', Action: 's3:DeleteObject', NotResource: 'arn:aws:s3:::b' }]));
  const grant = facts.relations.find((r) => r.type === 'grant');
  assert.equal(grant.to, 'any:*');
  assert.equal(grant.detail.scope.targets, 'all');
  assert.deepEqual(grant.detail.excludedTargets, [{ value: 'arn:aws:s3:::b', targets: ['aws_s3_bucket.b'] }]);
  assert.ok(evaluate(facts).some((x) => x.rule === 'broad-permission'));
});

test('Deny の文を許可とは別の事実として読む', () => {
  const facts = extractFacts(roleWith([{ Effect: 'Allow', Action: 's3:*', Resource: '*' }, { Effect: 'Deny', Action: 's3:*', NotResource: 'arn:aws:s3:::b', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }]));
  const [deny] = facts.relations.filter((r) => r.type === 'deny');
  assert.deepEqual([deny.from, deny.to, deny.detail.conditional, deny.detail.excludedTargets[0].targets], ['aws_iam_role.r', 'any:*', true, ['aws_s3_bucket.b']]);
  assert.equal(facts.relations.filter((r) => r.type === 'grant').length, 1, '許可は消さない');
});

test('リソースポリシーのすべての相手への Deny は、そのリソースの制限になる', () => {
  const bucket = pair('aws_s3_bucket.b', 'aws_s3_bucket');
  const policy = pair('aws_s3_bucket_policy.p', 'aws_s3_bucket_policy', { bucket: refs('aws_s3_bucket.b.id', 'aws_s3_bucket.b') }, { policy: JSON.stringify({ Statement: [{ Effect: 'Deny', Principal: '*', Action: 's3:*', Resource: '*', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }] }) });
  const deny = extractFacts(planOf(bucket, policy)).relations.find((r) => r.type === 'deny');
  assert.deepEqual([deny.from, deny.to, deny.detail.conditional], ['principal:*', 'aws_s3_bucket.b', true]);
});

test('未対応のリソース: IaC の道具は数えず、Datadog は読む', () => {
  const tools = ['random_password', 'null_resource', 'time_sleep', 'local_file', 'terraform_data'].map((type) => pair(`${type}.x`, type));
  const monitor = pair('datadog_monitor.m', 'datadog_monitor', {}, { name: 'cpu', type: 'metric alert', query: 'avg:cpu{*} > 90' });
  const facts = extractFacts(planOf(...tools, monitor));
  assert.deepEqual(facts.meta.unsupported, {});
  const node = deriveModel(facts).nodes.find((n) => n.id === 'datadog_monitor.m');
  assert.deepEqual([node.name, node.kind, node.settings.map((s) => s.value)], ['cpu', 'Datadog モニター', ['metric alert', 'avg:cpu{*} > 90']]);
  const mixed = deriveModel(extractFacts(planOf(monitor, pair('aws_s3_bucket.b', 'aws_s3_bucket'))));
  const frameOf = (id) => mixed.views.unified.parents[id];
  assert.notEqual(frameOf('datadog_monitor.m'), frameOf('aws_s3_bucket.b'), 'クラウドの枠に入れない');
});

test('ポートの読めない送信ルールでは、届かないと言わない', () => {
  const rule = pair('aws_security_group_rule.e', 'aws_security_group_rule', { security_group_id: sgRef('a'), from_port: refs('aws_db_instance.d.port'), to_port: refs('aws_db_instance.d.port') }, { type: 'egress', protocol: 'tcp', cidr_blocks: ['0.0.0.0/0'] });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingressFromA, rule)), []);
  const ingress = pair(`${INGRESS}.b`, INGRESS, { security_group_id: sgRef('b'), referenced_security_group_id: sgRef('a') }, { ip_protocol: 'tcp', referenced_security_group_id: 'sg-a' });
  const wide = pair(`${EGRESS}.a`, EGRESS, { security_group_id: sgRef('a'), referenced_security_group_id: sgRef('b') }, { ip_protocol: 'tcp', from_port: 0, to_port: 65535, referenced_security_group_id: 'sg-b' });
  assert.deepEqual(blocked(planOf(...sgs('a', 'b'), instance('x', 'a'), instance('y', 'b'), ingress, wide)), []);
});

test('AWS が SG を足す種類は、付いている SG を読み切れないので届かないと言わない', () => {
  const cluster = pair('aws_eks_cluster.c', 'aws_eks_cluster', { vpc_config: [{ security_group_ids: refs(`${SG}.a.id`, `${SG}.a`) }] }, { vpc_config: [{ security_group_ids: ['sg-a'] }] });
  const plan = planOf(...sgs('a', 'b'), cluster, instance('y', 'b'), ingressFromA);
  assert.deepEqual(blocked(plan), []);
  assert.deepEqual(unreadBlocked(plan), [['aws_eks_cluster.c', 'aws_instance.y']]);
});

test('Deny を重ねた文書からも読み、文字列にしかない Deny はあることを残す', () => {
  const inner = { ...pair('data.aws_iam_policy_document.tls', 'aws_iam_policy_document', { statement: [{ effect: { constant_value: 'Deny' }, actions: { constant_value: ['s3:*'] }, resources: { constant_value: ['*'] }, principals: [{ type: { constant_value: '*' }, identifiers: { constant_value: ['*'] } }] }] }) };
  inner[0].mode = 'data'; inner[1].mode = 'data'; inner[1].values = { statement: [{ effect: 'Deny', actions: ['s3:*'], resources: ['*'], principals: [{ type: '*', identifiers: ['*'] }] }] }; 
  const combined = pair('data.aws_iam_policy_document.combined', 'aws_iam_policy_document', { source_policy_documents: refs('data.aws_iam_policy_document.tls.json', 'data.aws_iam_policy_document.tls') });
  combined[0].mode = 'data'; combined[1].mode = 'data';
  const plan = planOf(pair('aws_s3_bucket.b', 'aws_s3_bucket'), inner, combined, pair('aws_s3_bucket_policy.p', 'aws_s3_bucket_policy', { bucket: refs('aws_s3_bucket.b.id', 'aws_s3_bucket.b'), policy: refs('data.aws_iam_policy_document.combined.json', 'data.aws_iam_policy_document.combined') }));
  plan.resource_changes = [{ address: 'data.aws_iam_policy_document.combined', type: 'aws_iam_policy_document', name: 'combined', mode: 'data', change: { actions: ['read'], after: {}, after_unknown: { json: true } } }, { address: 'data.aws_iam_policy_document.tls', type: 'aws_iam_policy_document', name: 'tls', mode: 'data', change: { actions: ['read'], after: {}, after_unknown: { json: true } } }, { address: 'aws_s3_bucket_policy.p', type: 'aws_s3_bucket_policy', name: 'p', mode: 'managed', change: { actions: ['create'], after: {}, after_unknown: { policy: true } } }];
  assert.deepEqual(extractFacts(plan).relations.filter((r) => r.type === 'deny').map((r) => [r.from, r.to]), [['principal:*', 'aws_s3_bucket.b']]);
});

test('Datadog を足しても、クラウドの枠は変わらない', () => {
  const bucket = pair('aws_s3_bucket.b', 'aws_s3_bucket');
  const monitor = pair('datadog_monitor.m', 'datadog_monitor', {}, { name: 'cpu' });
  const framesOf = (model) => model.views.unified.nodes.filter((id) => /^(?:region|account):/.test(id) && !id.includes('グローバル') && !id.includes('Datadog'));
  const before = framesOf(deriveModel(extractFacts(planOf(bucket))));
  assert.deepEqual(framesOf(deriveModel(extractFacts(planOf(bucket, monitor)))), before);
  const many = ['a', 'b', 'c'].map((n) => pair(`datadog_monitor.${n}`, 'datadog_monitor', {}, { name: n }));
  const model = deriveModel(extractFacts(planOf(bucket, ...many)));
  assert.ok(!model.views.unified.nodes.some((id) => /null/.test(id)), 'Datadog が多くても枠の名前は null にならない');
  assert.ok(deriveModel(extractFacts(planOf(...many))).views.unified.nodes.every((id) => !/null/.test(id)));
});
