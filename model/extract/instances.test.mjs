// for_each のインスタンスが、別の for_each リソースのどのインスタンスを指すかの解決
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allRefsOf, indexPlan as readPlan, refsOf, sensitiveStrings, UNKNOWN, valueAt } from './plan.mjs';
import { explicitFlows } from './aws/wiring.mjs';
import { awsCloud } from './aws/cloud.mjs';
import { withKeyNameBasis } from './facts.mjs';
import { parseDynamicGuards, parseIndexTemplates, parseIndirectIndexes, parseInlineForEach, parseLocalLookups, parseLocalMapLiterals, parseLocalMaps, parseModuleMapLiterals } from './terraform/source.mjs';

const refs = (...r) => ({ references: r });
const cfg = (address, type, expressions = {}, extra = {}) => ({ address, type, name: address.split('.').at(-1), mode: 'managed', expressions, ...extra });
const instance = (type, name, key, values = {}) => ({ address: `${type}.${name}["${key}"]`, type, name, mode: 'managed', values });

/** target ブロックのインスタンスと、それを参照する source ブロックのインスタンスを持つ plan */
function planOf({ sourceKeys, targetKeys, expression, forEach }) {
  return {
    configuration: {
      root_module: {
        resources: [
          cfg('aws_lambda_function.fn', 'aws_lambda_function'),
          cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { function_name: expression }, forEach ? { for_each_expression: forEach } : {}),
        ],
      },
    },
    planned_values: {
      root_module: {
        resources: [
          ...targetKeys.map((k) => instance('aws_lambda_function', 'fn', k)),
          ...sourceKeys.map((k) => instance('aws_lambda_event_source_mapping', 'm', k)),
        ],
      },
    },
  };
}

const FN = (key) => `aws_lambda_function.fn["${key}"]`;
const MAPPING = (key) => `aws_lambda_event_source_mapping.m["${key}"]`;

function targetsOf(plan, sourceKey, options) {
  const index = indexPlan(plan, options);
  return refsOf(index.get(MAPPING(sourceKey)).expressions.function_name, index);
}

const indexPlan = (plan, options = {}) => readPlan(plan, { ...options, identifierAttrs: awsCloud.identifierAttrs });

test('x[each.value] は toset ならキーそのもののインスタンスを指す', () => {
  const plan = planOf({ sourceKeys: ['a', 'b'], targetKeys: ['a', 'b', 'c'], expression: refs('aws_lambda_function.fn', 'each.value') });
  assert.deepEqual(targetsOf(plan, 'b'), [FN('b')]);
});

test('x[each.value] は locals の map に書かれた値のインスタンスを指す', () => {
  const plan = planOf({
    sourceKeys: ['email', 'fulfilment'],
    targetKeys: ['charge', 'notify', 'ship'],
    expression: refs('aws_lambda_function.fn', 'each.value'),
    forEach: refs('local.queues'),
  });
  const localMapLiterals = { '': parseLocalMapLiterals('locals {\n  queues = {\n    fulfilment = "ship"\n    email      = "notify"\n  }\n}\n') };
  assert.deepEqual(targetsOf(plan, 'email', { localMapLiterals }), [FN('notify')]);
  assert.deepEqual(targetsOf(plan, 'fulfilment', { localMapLiterals }), [FN('ship')]);
});

test('x[each.value.k] は map のエントリの中の値のインスタンスを指す', () => {
  const plan = planOf({
    sourceKeys: ['ex'],
    targetKeys: ['http', 'https'],
    expression: refs('aws_lambda_function.fn', 'each.value.listener_key', 'each.value'),
    forEach: refs('local.rules'),
  });
  const localMapLiterals = { '': parseLocalMapLiterals('locals {\n  rules = {\n    ex = {\n      listener_key = "https"\n    }\n  }\n}\n') };
  assert.deepEqual(targetsOf(plan, 'ex', { localMapLiterals }), [FN('https')]);
});

test('モジュールに渡した map の値でも指す先を絞る', () => {
  const plan = {
    configuration: {
      root_module: {
        module_calls: {
          svc: {
            expressions: {},
            module: {
              resources: [
                cfg('aws_lambda_function.fn', 'aws_lambda_function'),
                cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { function_name: refs('aws_lambda_function.fn', 'each.value.fn', 'each.value') }, { for_each_expression: refs('var.rules') }),
              ],
            },
          },
        },
      },
    },
    planned_values: {
      root_module: {
        child_modules: [{
          resources: [
            { ...instance('aws_lambda_function', 'fn', 'a'), address: 'module.svc.aws_lambda_function.fn["a"]' },
            { ...instance('aws_lambda_function', 'fn', 'b'), address: 'module.svc.aws_lambda_function.fn["b"]' },
            { ...instance('aws_lambda_event_source_mapping', 'm', 'x'), address: 'module.svc.aws_lambda_event_source_mapping.m["x"]' },
          ],
        }],
      },
    },
  };
  const literals = parseModuleMapLiterals('module "svc" {\n  rules = {\n    x = {\n      fn = "b"\n    }\n  }\n}\n');
  const index = indexPlan(plan, { moduleMapLiterals: { 'module.svc': literals.svc } });
  assert.deepEqual(refsOf(index.get('module.svc.aws_lambda_event_source_mapping.m["x"]').expressions.function_name, index), ['module.svc.aws_lambda_function.fn["b"]']);
});

test('for_each = aws_x.y の each.value は同じキーのインスタンスを指す', () => {
  const plan = planOf({
    sourceKeys: ['a', 'b'],
    targetKeys: ['a', 'b'],
    expression: refs('each.value.arn', 'each.value'),
    forEach: refs('aws_lambda_function.fn'),
  });
  assert.deepEqual(targetsOf(plan, 'a'), [FN('a')]);
});

test('x["${each.key}-worker"] はソースのテンプレートを展開したインスタンスを指す', () => {
  const plan = planOf({ sourceKeys: ['d0', 'd1'], targetKeys: ['d0-api', 'd0-worker', 'd1-api', 'd1-worker'], expression: refs('aws_lambda_function.fn', 'each.key') });
  const code = 'resource "aws_lambda_event_source_mapping" "m" {\n  function_name = aws_lambda_function.fn["${each.key}-worker"].arn\n}\n';
  assert.deepEqual(targetsOf(plan, 'd1', { indexTemplates: parseIndexTemplates(code) }), [FN('d1-worker')]);
});

test('生成された map の each.value.k は、自分のキーに区切りで含まれるインスタンスが1つだけならそれを指す', () => {
  const plan = planOf({
    sourceKeys: ['domain01-api'],
    targetKeys: ['domain00', 'domain01', 'domain010'],
    expression: refs('aws_lambda_function.fn', 'each.value.domain', 'each.value'),
    forEach: refs('local.functions'),
  });
  assert.deepEqual(targetsOf(plan, 'domain01-api'), [FN('domain01')]);
});

const GENERATED = { expression: refs('aws_lambda_function.fn', 'each.value.domain', 'each.value'), forEach: refs('local.functions') };

/** 指定のインスタンスに values を足した plan */
function withValues(plan, valuesOf) {
  const resources = plan.planned_values.root_module.resources.map((r) => ({ ...r, values: { ...r.values, ...valuesOf[r.address] } }));
  return { ...plan, planned_values: { root_module: { resources } } };
}

test('キー名の一致より、自分の値に書かれた名前を優先し、推定にしない', () => {
  const plan = withValues(planOf({ sourceKeys: ['domain00-api'], targetKeys: ['domain00', 'domain01'], ...GENERATED }), {
    [FN('domain00')]: { function_name: 'fn-a', arn: 'arn:aws:lambda:us-east-1:1:function:fn-a' },
    [FN('domain01')]: { function_name: 'fn-b', arn: 'arn:aws:lambda:us-east-1:1:function:fn-b' },
    [MAPPING('domain00-api')]: { function_name: 'arn:aws:lambda:us-east-1:1:function:fn-b' },
  });
  assert.deepEqual(targetsOf(plan, 'domain00-api'), [FN('domain01')]);
  assert.deepEqual([...indexPlan(plan).get(MAPPING('domain00-api')).keyNamed], []);
});

test('自分の値の照合は 1 語として見る（fn-a は fn-a-2 に合わない）', () => {
  const plan = withValues(planOf({ sourceKeys: ['x'], targetKeys: ['a', 'b'], ...GENERATED }), {
    [FN('a')]: { function_name: 'fn-a', arn: 'arn:aws:lambda:us-east-1:1:function:fn-a' },
    [FN('b')]: { function_name: 'fn-a-2', arn: 'arn:aws:lambda:us-east-1:1:function:fn-a-2' },
    [MAPPING('x')]: { function_name: 'fn-a-2' },
  });
  assert.deepEqual(targetsOf(plan, 'x'), [FN('b')]);
});

test('値の照合は同じ属性の中だけで行う', () => {
  const plan = withValues(planOf({ sourceKeys: ['x'], targetKeys: ['a', 'b'], ...GENERATED }), {
    [FN('a')]: { function_name: 'fn-a' },
    [FN('b')]: { function_name: 'fn-b' },
    [MAPPING('x')]: { function_name: 'fn-a', description: 'fn-b' },
  });
  assert.deepEqual(targetsOf(plan, 'x'), [FN('a')]);
});

test('値で決まらずキー名で絞ったインスタンスは、推定として記録する', () => {
  const plan = planOf({ sourceKeys: ['domain01-api'], targetKeys: ['domain00', 'domain01'], ...GENERATED });
  assert.deepEqual([...indexPlan(plan).get(MAPPING('domain01-api')).keyNamed], [FN('domain01')]);
});

test('キーに含まれる候補が複数あるときは、絞らずに全インスタンスのままにする', () => {
  const plan = planOf({
    sourceKeys: ['a-b'],
    targetKeys: ['a', 'b', 'c'],
    expression: refs('aws_lambda_function.fn', 'each.value.k', 'each.value'),
    forEach: refs('local.generated'),
  });
  assert.deepEqual(targetsOf(plan, 'a-b'), [FN('a'), FN('b'), FN('c')]);
});

test('for_each = { k = 参照 } の each.value は、そのキーに書かれた参照だけを指す', () => {
  const plan = {
    configuration: {
      root_module: {
        resources: [
          cfg('aws_lambda_function.a', 'aws_lambda_function'),
          cfg('aws_lambda_function.b', 'aws_lambda_function'),
          cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { function_name: refs('each.value') }, {
            for_each_expression: refs('aws_lambda_function.a.arn', 'aws_lambda_function.a', 'aws_lambda_function.b.arn', 'aws_lambda_function.b'),
          }),
        ],
      },
    },
    planned_values: {
      root_module: {
        resources: [
          { address: 'aws_lambda_function.a', type: 'aws_lambda_function', name: 'a', mode: 'managed', values: {} },
          { address: 'aws_lambda_function.b', type: 'aws_lambda_function', name: 'b', mode: 'managed', values: {} },
          instance('aws_lambda_event_source_mapping', 'm', 'one'),
          instance('aws_lambda_event_source_mapping', 'm', 'two'),
        ],
      },
    },
  };
  const code = 'resource "aws_lambda_event_source_mapping" "m" {\n  for_each = {\n    one = aws_lambda_function.a.arn\n    two = aws_lambda_function.b.arn\n  }\n}\n';
  assert.deepEqual(targetsOf(plan, 'two', { inlineForEach: parseInlineForEach(code) }), ['aws_lambda_function.b']);
});

test('for_each = merge({ ... }, ...) も、キーごとの参照を読む', () => {
  const code = `resource "aws_vpc_security_group_ingress_rule" "db" {
  for_each = merge(
    {
      app = aws_security_group.app.id
    },
    {
      batch = aws_security_group.batch.id
    },
    var.extra != null ? { extra = var.extra } : {}
  )
}
`;
  assert.deepEqual(parseInlineForEach(code), {
    'aws_vpc_security_group_ingress_rule.db': { app: ['aws_security_group.app'], batch: ['aws_security_group.batch'] },
  });
});

test('dynamic の中の for_each = merge(...) は、ブロックのキーとして読まない', () => {
  const code = 'resource "aws_lb" "x" {\n  dynamic "a" {\n    for_each = merge(\n      {\n        k = aws_s3_bucket.b.id\n      }\n    )\n  }\n}\n';
  assert.deepEqual(parseInlineForEach(code), {});
});

test('each を使わない参照は全インスタンスのままにする', () => {
  const plan = planOf({ sourceKeys: ['a'], targetKeys: ['a', 'b'], expression: refs('aws_lambda_function.fn') });
  assert.deepEqual(targetsOf(plan, 'a'), [FN('a'), FN('b')]);
});

function mappingPlan(functionName) {
  return {
    configuration: {
      root_module: {
        resources: [
          cfg('aws_lambda_function.fn', 'aws_lambda_function'),
          cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
          cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: refs('aws_sqs_queue.q'), function_name: functionName }),
        ],
      },
    },
    planned_values: {
      root_module: {
        resources: [
          instance('aws_lambda_function', 'fn', 'a'),
          instance('aws_lambda_function', 'fn', 'b'),
          { address: 'aws_sqs_queue.q', type: 'aws_sqs_queue', name: 'q', mode: 'managed', values: {} },
          { address: 'aws_lambda_event_source_mapping.m', type: 'aws_lambda_event_source_mapping', name: 'm', mode: 'managed', values: {} },
        ],
      },
    },
  };
}

test('Event Source Mapping の関数が絞れないときは、先頭を選ばずに候補すべてへ推定の線を出す', () => {
  const edges = explicitFlows(indexPlan(mappingPlan(refs('aws_lambda_function.fn'))), {}).filter((e) => e.source === 'aws_sqs_queue.q');
  assert.deepEqual(edges.map((e) => e.target).sort(), [FN('a'), FN('b')]);
  assert.ok(edges.every((e) => e.basis === 'inferred'));
});

test('Event Source Mapping の関数が1つに絞れたら、推定ではない線になる', () => {
  const edges = explicitFlows(indexPlan(mappingPlan(refs('aws_lambda_function.fn["a"]', 'aws_lambda_function.fn'))), {}).filter((e) => e.source === 'aws_sqs_queue.q');
  assert.deepEqual(edges.map((e) => e.target), [FN('a')]);
  assert.notEqual(edges[0].basis, 'inferred');
});

function dynamicPlan() {
  return {
    configuration: {
      root_module: {
        resources: [
          cfg('aws_lb_target_group.tg', 'aws_lb_target_group'),
          cfg('aws_ecs_service.svc', 'aws_ecs_service', {}, { for_each_expression: refs('local.services') }),
        ],
      },
    },
    planned_values: {
      root_module: {
        resources: [
          { address: 'aws_lb_target_group.tg', type: 'aws_lb_target_group', name: 'tg', mode: 'managed', values: {} },
          instance('aws_ecs_service', 'svc', 'gateway'),
          instance('aws_ecs_service', 'svc', 'users'),
          instance('aws_ecs_service', 'svc', 'orders'),
        ],
      },
    },
  };
}

const serviceWith = (forEach) => `resource "aws_ecs_service" "svc" {
  dynamic "load_balancer" {
    for_each = ${forEach}
    content {
      target_group_arn = aws_lb_target_group.tg.arn
    }
  }
}
`;

function dynamicTargets(forEach, key) {
  const code = serviceWith(forEach);
  const index = indexPlan(dynamicPlan(), {
    dynamics: { 'aws_ecs_service.svc': { load_balancer: ['aws_lb_target_group.tg'] } },
    dynamicGuards: parseDynamicGuards(code),
  });
  return allRefsOf(index.get(`aws_ecs_service.svc["${key}"]`).expressions.load_balancer, index);
}

const TG = ['aws_lb_target_group.tg'];

test('dynamic の for_each が each.key == "x" なら、そのキーのインスタンスだけが参照を持つ', () => {
  assert.deepEqual(dynamicTargets('each.key == "gateway" ? [1] : []', 'gateway'), TG);
  assert.deepEqual(dynamicTargets('each.key == "gateway" ? [1] : []', 'users'), []);
});

test('dynamic の for_each の空の側が逆でも、条件を読み取る', () => {
  assert.deepEqual(dynamicTargets('each.key == "gateway" ? [] : [1]', 'gateway'), []);
  assert.deepEqual(dynamicTargets('each.key != "gateway" ? [1] : []', 'gateway'), []);
  assert.deepEqual(dynamicTargets('each.key != "gateway" ? [1] : []', 'users'), TG);
});

test('dynamic の for_each が contains([...], each.key) なら、並んだキーのインスタンスだけが参照を持つ', () => {
  assert.deepEqual(dynamicTargets('contains(["gateway", "orders"], each.key) ? [1] : []', 'orders'), TG);
  assert.deepEqual(dynamicTargets('contains(["gateway", "orders"], each.key) ? [1] : []', 'users'), []);
});

test('読み取れない条件の dynamic は、全インスタンスが参照を持つままにする', () => {
  assert.deepEqual(dynamicTargets('var.enabled ? [1] : []', 'users'), TG);
});

function moduleOutputPlan(subnetRefs) {
  const subnet = (key, tier) => ({ address: `module.main.aws_subnet.this["${key}"]`, type: 'aws_subnet', name: 'this', mode: 'managed', values: { tags: { Name: `net-${key}`, Tier: tier } } });
  return {
    configuration: {
      root_module: {
        resources: [cfg('aws_instance.a', 'aws_instance', { subnet_id: subnetRefs })],
        module_calls: {
          main: {
            expressions: {},
            module: {
              resources: [cfg('aws_subnet.this', 'aws_subnet')],
              outputs: { subnet_ids: { expression: refs('aws_subnet.this') } },
            },
          },
        },
      },
    },
    planned_values: {
      root_module: {
        resources: [{ address: 'aws_instance.a', type: 'aws_instance', name: 'a', mode: 'managed', values: {} }],
        child_modules: [{ resources: [subnet('public-0', 'public'), subnet('public-1', 'public'), subnet('app-0', 'app')] }],
      },
    },
  };
}

function subnetsOfInstance(subnetRefs) {
  const index = indexPlan(moduleOutputPlan(subnetRefs));
  return refsOf(index.get('aws_instance.a').expressions.subnet_id, index);
}

test('module の map の出力を x["public"] で引くと、キーやタグに public を含むインスタンスだけを指す', () => {
  const targets = subnetsOfInstance(refs('module.main.subnet_ids["public"]', 'module.main.subnet_ids', 'module.main'));
  assert.deepEqual(targets, ['module.main.aws_subnet.this["public-0"]', 'module.main.aws_subnet.this["public-1"]']);
});

test('module の map の出力のキーが、どのインスタンスにも当てはまらなければ全インスタンスのままにする', () => {
  const targets = subnetsOfInstance(refs('module.main.subnet_ids["web"]', 'module.main.subnet_ids', 'module.main'));
  assert.equal(targets.length, 3);
});

test('module の出力をキーで引かないときは全インスタンスのままにする', () => {
  const targets = subnetsOfInstance(refs('module.main.subnet_ids', 'module.main'));
  assert.equal(targets.length, 3);
});

test('x[local.m[each.key]] は自分と同じキーではなく、map に書かれた値のインスタンスを指す', () => {
  const plan = planOf({ sourceKeys: ['a', 'b'], targetKeys: ['a', 'b'], expression: refs('aws_lambda_function.fn', 'local.next', 'each.key') });
  const code = 'resource "aws_lambda_event_source_mapping" "m" {\n  function_name = aws_lambda_function.fn[local.next[each.key]].arn\n}\n';
  const localMapLiterals = { '': parseLocalMapLiterals('locals {\n  next = {\n    a = "b"\n    b = "a"\n  }\n}\n') };
  assert.deepEqual(targetsOf(plan, 'a', { indirectIndexes: parseIndirectIndexes(code), localMapLiterals }), [FN('b')]);
});

test('x[local.m[each.key]] の map が読めないときは、自分と同じキーと決めつけず全インスタンスのままにする', () => {
  const plan = planOf({ sourceKeys: ['a'], targetKeys: ['a', 'b'], expression: refs('aws_lambda_function.fn', 'local.next', 'each.key') });
  const code = 'resource "aws_lambda_event_source_mapping" "m" {\n  function_name = aws_lambda_function.fn[local.next[each.key]].arn\n}\n';
  assert.deepEqual(targetsOf(plan, 'a', { indirectIndexes: parseIndirectIndexes(code) }), [FN('a'), FN('b')]);
});

test('更新の plan で planned_values のマスクから外れた機密値も、after_sensitive を見て伏せる', () => {
  const resource = { address: 'aws_rds_cluster.db', type: 'aws_rds_cluster', name: 'db', mode: 'managed' };
  const plan = {
    configuration: { root_module: { resources: [cfg(resource.address, resource.type)] } },
    prior_state: { values: { root_module: { resources: [{ ...resource, values: { master_password: 'hunter22' }, sensitive_values: { master_password: true } }] } } },
    planned_values: { root_module: { resources: [{ ...resource, values: { master_password: 'hunter22' }, sensitive_values: {} }] } },
    resource_changes: [{ ...resource, change: { actions: ['update'], after: { master_password: 'hunter22' }, after_sensitive: { master_password: true } } }],
  };
  const indexed = indexPlan(plan).get(resource.address);
  assert.equal(indexed.shown.values.master_password, '(sensitive)');
  assert.equal(valueAt(indexed, 'master_password'), UNKNOWN);
  assert.deepEqual(sensitiveStrings(plan), ['hunter22']);
});

test('キー名で絞った参照から作った関係は、正本で inferred になる', () => {
  const index = new Map([['aws_iam_role_policy.p', { keyNamed: new Set(['aws_sqs_queue.q["a"]']) }]]);
  const relation = (to, basis = 'declared') => ({ from: 'aws_iam_role.r', to, basis, evidence: [{ address: 'aws_iam_role_policy.p' }] });
  const [named, other] = withKeyNameBasis([relation('aws_sqs_queue.q["a"]'), relation('aws_sqs_queue.q["b"]')], index);
  assert.equal(named.basis, 'inferred');
  assert.equal(named.rule, 'key-name-in-address');
  assert.equal(other.basis, 'declared');
});

const lookupPlan = (keys) => ({
  configuration: {
    root_module: {
      resources: [
        cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
        cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
        cfg('aws_lambda_function.fn', 'aws_lambda_function', { environment: [{ variables: refs('local.env', 'each.key') }] }),
      ],
    },
  },
  planned_values: {
    root_module: {
      resources: [
        instance('aws_s3_bucket', 'b', 'x'),
        instance('aws_s3_bucket', 'b', 'y'),
        { address: 'aws_sqs_queue.q', type: 'aws_sqs_queue', name: 'q', mode: 'managed', values: {} },
        ...keys.map((k) => instance('aws_lambda_function', 'fn', k)),
      ],
    },
  },
});
const ENV_LOCAL = 'locals {\n  env = {\n    a = { BUCKET = aws_s3_bucket.b["x"].id }\n    b = { QUEUE = aws_sqs_queue.q.id }\n  }\n}\n';
const envTargets = (key, code) => {
  const index = indexPlan(lookupPlan(['a', 'b']), { locals: { '': { env: ['aws_s3_bucket.b', 'aws_sqs_queue.q'] } }, localMaps: { '': parseLocalMaps(ENV_LOCAL) }, localLookups: parseLocalLookups(code) });
  return allRefsOf(index.get(FN(key)).expressions.environment, index);
};

test('local.m[each.key] は、自分のキーのエントリの参照だけを指す。書かれた添字のインスタンスに絞る', () => {
  const code = 'resource "aws_lambda_function" "fn" {\n  environment {\n    variables = local.env[each.key]\n  }\n}\n';
  assert.deepEqual(envTargets('a', code), ['aws_s3_bucket.b["x"]']);
  assert.deepEqual(envTargets('b', code), ['aws_sqs_queue.q']);
});

test('local.m["k"] は、書かれたキーのエントリの参照だけを指す', () => {
  const code = 'resource "aws_lambda_function" "fn" {\n  environment {\n    variables = local.env["b"]\n  }\n}\n';
  assert.deepEqual(envTargets('a', code), ['aws_sqs_queue.q']);
});

test('map 全体も参照しているブロックは、キーで絞らない', () => {
  const code = 'resource "aws_lambda_function" "fn" {\n  environment {\n    variables = merge(local.env[each.key], { ALL = jsonencode(local.env) })\n  }\n}\n';
  assert.deepEqual(envTargets('b', code).sort(), ['aws_s3_bucket.b["x"]', 'aws_s3_bucket.b["y"]', 'aws_sqs_queue.q']);
});
