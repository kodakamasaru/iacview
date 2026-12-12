import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../model/extract/facts.mjs';

const cfg = (address, type, expressions = {}, extra = {}) => ({ address, type, name: address.replace(/\[.*\]$/, '').split('.').at(-1), mode: 'managed', expressions, ...extra });
const val = (address, type, values = {}) => ({ address, type, name: address.replace(/\[.*\]$/, '').split('.').at(-1), mode: 'managed', values });
const refs = (...references) => ({ references });

function planOf(configs, planned, unknown = {}) {
  return {
    configuration: { root_module: { resources: configs }, provider_config: { aws: { expressions: { region: { constant_value: 'ap-northeast-1' } } } } },
    planned_values: { root_module: { resources: planned } },
    resource_changes: Object.entries(unknown).map(([address, after_unknown]) => ({ address, type: planned.find((r) => r.address === address).type, change: { actions: ['create'], after: planned.find((r) => r.address === address).values, after_unknown } })),
  };
}

const relationsOf = (facts, type) => facts.relations.filter((r) => r.type === type);
const targets = (facts, type) => relationsOf(facts, type).map((r) => r.to).sort();

const VPC = val('aws_vpc.main', 'aws_vpc', { id: 'vpc-0abc123', cidr_block: '10.0.0.0/16' });

test('local を通る参照は、値の識別子で決める。値の一致なので推定として記録する', () => {
  const plan = planOf([cfg('aws_vpc.main', 'aws_vpc'), cfg('aws_vpc.other', 'aws_vpc'), cfg('aws_subnet.a', 'aws_subnet', { vpc_id: refs('local.vpc_id') })], [VPC, val('aws_vpc.other', 'aws_vpc', { id: 'vpc-0def456' }), val('aws_subnet.a', 'aws_subnet', { vpc_id: 'vpc-0abc123', cidr_block: '10.0.1.0/24' })]);
  const facts = extractFacts(plan);
  assert.deepEqual(targets(facts, 'in-network'), ['aws_vpc.main']);
  assert.equal(relationsOf(facts, 'in-network')[0].basis, 'inferred');
  assert.equal(relationsOf(facts, 'in-network')[0].rule, 'value-in-attribute');
  assert.equal(facts.meta.unreadReferences, 0);
});

test('名前は別のリソースと重なるので、local の参照先を名前では決めない', () => {
  const plan = planOf(
    [cfg('aws_lambda_function.f', 'aws_lambda_function', { description: refs('local.name') }), cfg('aws_cloudwatch_event_bus.b', 'aws_cloudwatch_event_bus')],
    [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', description: 'platform' }), val('aws_cloudwatch_event_bus.b', 'aws_cloudwatch_event_bus', { name: 'platform' })],
  );
  const lambda = extractFacts(plan).resources.find((r) => r.id === 'aws_lambda_function.f');
  assert.deepEqual(lambda.related ?? [], []);
});

test('値が未確定で、求める種類の候補が 1 つだけなら、推定として結ぶ', () => {
  const plan = planOf([cfg('aws_vpc.main', 'aws_vpc'), cfg('aws_subnet.a', 'aws_subnet', { vpc_id: refs('local.vpc_id') })], [VPC, val('aws_subnet.a', 'aws_subnet', { cidr_block: '10.0.1.0/24' })], { 'aws_subnet.a': { vpc_id: true } });
  const facts = extractFacts(plan);
  const [relation] = relationsOf(facts, 'in-network');
  assert.equal(relation.to, 'aws_vpc.main');
  assert.equal(relation.basis, 'inferred');
  assert.equal(relation.rule, 'sole-candidate');
  assert.equal(facts.meta.unreadReferences, 0);
});

test('候補が 2 つ以上なら決めず、読めなかった参照として数える', () => {
  const plan = planOf(
    [cfg('aws_vpc.main', 'aws_vpc'), cfg('aws_vpc.other', 'aws_vpc'), cfg('aws_subnet.a', 'aws_subnet', { vpc_id: refs('local.vpc_id') })],
    [VPC, val('aws_vpc.other', 'aws_vpc', { id: 'vpc-0def456' }), val('aws_subnet.a', 'aws_subnet', { cidr_block: '10.0.1.0/24' })],
    { 'aws_subnet.a': { vpc_id: true } },
  );
  const facts = extractFacts(plan);
  assert.deepEqual(targets(facts, 'in-network'), []);
  assert.equal(facts.meta.unreadReferences, 1);
});

const FUNCTIONS = ['domain0-api', 'domain0-worker', 'domain1-api', 'domain1-worker'];
const functionConfig = cfg('aws_lambda_function.fn', 'aws_lambda_function', {}, { for_each_expression: refs('local.functions') });
const functions = FUNCTIONS.map((k) => val(`aws_lambda_function.fn["${k}"]`, 'aws_lambda_function', { function_name: `p-${k}`, arn: `arn:aws:lambda:ap-northeast-1:111111111111:function:p-${k}` }));
const queueConfig = cfg('aws_sqs_queue.q', 'aws_sqs_queue', {}, { for_each_expression: refs('local.domains') });
const queues = ['domain0', 'domain1'].map((k) => val(`aws_sqs_queue.q["${k}"]`, 'aws_sqs_queue', { name: `p-${k}`, arn: `arn:aws:sqs:ap-northeast-1:111111111111:p-${k}` }));
const mappingConfig = cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: refs('aws_sqs_queue.q', 'each.key'), function_name: refs('aws_lambda_function.fn', 'each.key') }, { for_each_expression: refs('local.domains') });

test('x["${each.key}-worker"] は、値が読めれば値に書かれたインスタンスだけを結ぶ', () => {
  const mappings = ['domain0', 'domain1'].map((k) => val(`aws_lambda_event_source_mapping.m["${k}"]`, 'aws_lambda_event_source_mapping', { event_source_arn: `arn:aws:sqs:ap-northeast-1:111111111111:p-${k}`, function_name: `arn:aws:lambda:ap-northeast-1:111111111111:function:p-${k}-worker` }));
  const facts = extractFacts(planOf([functionConfig, queueConfig, mappingConfig], [...functions, ...queues, ...mappings]));
  assert.deepEqual(targets(facts, 'flow'), ['aws_lambda_function.fn["domain0-worker"]', 'aws_lambda_function.fn["domain1-worker"]']);
  assert.ok(relationsOf(facts, 'flow').every((r) => r.basis !== 'inferred'));
});

test('値が未確定なら、名前に自分のキーを含むインスタンスだけを推定として結ぶ', () => {
  const mappings = ['domain0', 'domain1'].map((k) => val(`aws_lambda_event_source_mapping.m["${k}"]`, 'aws_lambda_event_source_mapping', { event_source_arn: `arn:aws:sqs:ap-northeast-1:111111111111:p-${k}` }));
  const unknown = Object.fromEntries(mappings.map((m) => [m.address, { function_name: true }]));
  const facts = extractFacts(planOf([functionConfig, queueConfig, mappingConfig], [...functions, ...queues, ...mappings], unknown));
  const flows = relationsOf(facts, 'flow');
  assert.equal(flows.length, FUNCTIONS.length);
  assert.ok(flows.every((r) => r.basis === 'inferred'));
  assert.ok(flows.every((r) => r.from.match(/domain\d/)[0] === r.to.match(/domain\d/)[0]));
});

test('each.value の候補が複数のブロックにまたがるとき、値に書かれたブロックだけを結ぶ', () => {
  const fn = (name) => ({ expression: refs(`aws_lambda_function.${name}`) });
  const plan = planOf(
    [cfg('aws_lambda_function.a', 'aws_lambda_function'), cfg('aws_lambda_function.b', 'aws_lambda_function'), cfg('aws_sqs_queue.q', 'aws_sqs_queue'), cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: refs('aws_sqs_queue.q'), function_name: refs('each.value') }, { for_each_expression: refs(fn('a').expression.references[0], fn('b').expression.references[0]) })],
    [val('aws_lambda_function.a', 'aws_lambda_function', { function_name: 'fn-a' }), val('aws_lambda_function.b', 'aws_lambda_function', { function_name: 'fn-b' }), val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'queue-q', arn: 'arn:aws:sqs:ap-northeast-1:111111111111:queue-q' }), val('aws_lambda_event_source_mapping.m["x"]', 'aws_lambda_event_source_mapping', { event_source_arn: 'arn:aws:sqs:ap-northeast-1:111111111111:queue-q', function_name: 'fn-b' })],
  );
  assert.deepEqual(targets(extractFacts(plan), 'flow'), ['aws_lambda_function.b']);
});

const SUBNETS = [cfg('aws_vpc.main', 'aws_vpc'), cfg('aws_subnet.app', 'aws_subnet', { vpc_id: refs('aws_vpc.main.id') }), cfg('aws_subnet.db', 'aws_subnet', { vpc_id: refs('aws_vpc.main.id') })];
const subnetValues = [VPC, val('aws_subnet.app', 'aws_subnet', { id: 'subnet-0aaa111', cidr_block: '10.0.1.0/24' }), val('aws_subnet.db', 'aws_subnet', { id: 'subnet-0bbb222', cidr_block: '10.0.2.0/24' })];
const dynamicLambda = val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', vpc_config: [{ subnet_ids: ['subnet-0aaa111'], security_group_ids: [] }] });

test('dynamic のブロックは式が出ないので、ソースが無ければ値の識別子から読む', () => {
  const facts = extractFacts(planOf([...SUBNETS, cfg('aws_lambda_function.f', 'aws_lambda_function')], [...subnetValues, dynamicLambda]));
  assert.deepEqual(relationsOf(facts, 'in-subnet').filter((r) => r.from === 'aws_lambda_function.f').map((r) => r.to), ['aws_subnet.app']);
});

test('ブロックの値が未確定なら、読めなかった参照として数える', () => {
  const lambda = val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', vpc_config: [{ security_group_ids: [] }] });
  const facts = extractFacts(planOf([...SUBNETS, cfg('aws_lambda_function.f', 'aws_lambda_function')], [...subnetValues, lambda], { 'aws_lambda_function.f': { vpc_config: [{ subnet_ids: true }] } }));
  assert.equal(facts.meta.unreadReferences, 1);
});

test('丸ごと未確定のブロックは計算される値なので数えない', () => {
  const lambda = val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f' });
  const facts = extractFacts(planOf([cfg('aws_lambda_function.f', 'aws_lambda_function')], [lambda], { 'aws_lambda_function.f': { logging_config: true } }));
  assert.equal(facts.meta.unreadReferences, 0);
});

test('ソースを読めたモジュールでは、式の無いブロックを値から補わない', () => {
  const facts = extractFacts(planOf([...SUBNETS, cfg('aws_lambda_function.f', 'aws_lambda_function')], [...subnetValues, dynamicLambda]), {}, { locals: { '': {} } });
  assert.deepEqual(relationsOf(facts, 'in-subnet').filter((r) => r.from === 'aws_lambda_function.f'), []);
});

const lambdaWith = (expressions, values, unknown) =>
  planOf(
    [cfg('aws_lambda_function.api', 'aws_lambda_function', expressions), cfg('aws_rds_cluster.orders', 'aws_rds_cluster'), cfg('aws_s3_bucket.assets', 'aws_s3_bucket'), cfg('aws_s3_bucket_public_access_block.assets', 'aws_s3_bucket_public_access_block')],
    [
      val('aws_lambda_function.api', 'aws_lambda_function', { function_name: 'fn-api', ...values }),
      val('aws_rds_cluster.orders', 'aws_rds_cluster', { id: 'shop-orders', arn: 'arn:aws:rds:ap-northeast-1:111111111111:cluster:shop-orders' }),
      val('aws_s3_bucket.assets', 'aws_s3_bucket', { id: 'shop-assets', bucket: 'shop-assets', arn: 'arn:aws:s3:::shop-assets' }),
      val('aws_s3_bucket_public_access_block.assets', 'aws_s3_bucket_public_access_block', { id: 'shop-assets', bucket: 'shop-assets' }),
    ],
    unknown,
  );
const relatedOf = (facts) => facts.resources.find((r) => r.id === 'aws_lambda_function.api').related ?? [];
const referencesOf = (facts) => relationsOf(facts, 'references').map((r) => r.to);
const relatedOfId = (facts, id) => facts.resources.find((r) => r.id === id)?.related ?? [];

test('ホスト名の一部が識別子と同じでも、値の一致にしない', () => {
  const facts = extractFacts(lambdaWith({ environment: [{ variables: refs('local.env') }] }, { environment: [{ variables: { DB: 'shop-orders.db-proxy-abc.ap-northeast-1.rds.amazonaws.com' } }] }));
  assert.deepEqual(referencesOf(facts), []);
});

test('パスの一部が識別子と同じでも、値の一致にしない', () => {
  const facts = extractFacts(lambdaWith({ environment: [{ variables: refs('local.env') }] }, { environment: [{ variables: { CODE: 's3://shop-orders/shop-assets/main.py' } }] }));
  assert.deepEqual(referencesOf(facts), []);
});

test('ARN は値の途中でも一致として読み、推定にしない', () => {
  const facts = extractFacts(lambdaWith({ environment: [{ variables: refs('local.env') }] }, { environment: [{ variables: { BUCKET: 'arn:aws:s3:::shop-assets/*' } }] }));
  assert.ok(relatedOf(facts).concat(referencesOf(facts)).includes('aws_s3_bucket.assets'));
  assert.ok(facts.relations.every((r) => r.rule !== 'value-in-attribute'));
});

test('同じ識別子を持つ部品ではなく、本体に結ぶ', () => {
  const facts = extractFacts(lambdaWith({ environment: [{ variables: refs('local.env') }] }, { environment: [{ variables: { BUCKET: 'shop-assets' } }] }));
  const found = relatedOf(facts).concat(referencesOf(facts));
  assert.ok(!found.includes('aws_s3_bucket_public_access_block.assets'));
});

test('tags の値は参照先にしない', () => {
  const facts = extractFacts(lambdaWith({ tags: refs('local.tags') }, { tags: { Bucket: 'shop-assets' } }));
  assert.deepEqual(relatedOf(facts), []);
  assert.equal(facts.meta.unreadReferences, 0);
});

test('値の一致はスタックをまたがない', () => {
  const stack = (name) => ({ ...val('aws_vpc.main', 'aws_vpc', { id: 'vpc-0same123' }), address: `module.${name}.aws_vpc.main`, stack: name });
  const subnet = (name) => ({ ...val('aws_subnet.a', 'aws_subnet', { vpc_id: 'vpc-0same123', cidr_block: '10.0.1.0/24' }), address: `module.${name}.aws_subnet.a`, stack: name });
  const moduleOf = () => ({ resources: [cfg('aws_vpc.main', 'aws_vpc'), cfg('aws_subnet.a', 'aws_subnet', { vpc_id: refs('local.vpc_id') })] });
  const plan = {
    configuration: { root_module: { module_calls: { dev: { module: moduleOf() }, prod: { module: moduleOf() } } } },
    planned_values: { root_module: { child_modules: ['dev', 'prod'].map((name) => ({ address: `module.${name}`, resources: [stack(name), subnet(name)] })) } },
    resource_changes: [],
  };
  const pairs = relationsOf(extractFacts(plan), 'in-network').filter((r) => r.from.endsWith('aws_subnet.a')).map((r) => [r.from.split('.')[1], r.to.split('.')[1]]);
  assert.deepEqual(pairs.sort(), [['dev', 'dev'], ['prod', 'prod']]);
});

test('種類を試す読み取りでは、候補が 1 つでも local の参照先と決めない', () => {
  const plan = planOf(
    [
      cfg('aws_apigatewayv2_api.a', 'aws_apigatewayv2_api'),
      cfg('aws_lb.main', 'aws_lb'),
      cfg('aws_lb_listener.l', 'aws_lb_listener', { load_balancer_arn: refs('aws_lb.main.arn') }),
      cfg('aws_apigatewayv2_integration.i', 'aws_apigatewayv2_integration', { api_id: refs('aws_apigatewayv2_api.a.id'), integration_uri: refs('local.uri') }),
    ],
    [val('aws_apigatewayv2_api.a', 'aws_apigatewayv2_api', { name: 'api' }), val('aws_lb.main', 'aws_lb', { name: 'lb' }), val('aws_lb_listener.l', 'aws_lb_listener', {}), val('aws_apigatewayv2_integration.i', 'aws_apigatewayv2_integration', {})],
    { 'aws_apigatewayv2_integration.i': { integration_uri: true } },
  );
  assert.deepEqual(relationsOf(extractFacts(plan), 'flow').filter((r) => r.from === 'aws_apigatewayv2_api.a'), []);
});

test('説明文の中の ARN は、単語として一致しても事実にしない', () => {
  const facts = extractFacts(lambdaWith({ description: refs('local.d') }, { description: 'old: arn:aws:s3:::shop-assets' }));
  assert.ok(facts.relations.filter((r) => r.to === 'aws_s3_bucket.assets').every((r) => r.basis === 'inferred'));
});

test('階層のある識別子で、親に結ばない', () => {
  const plan = planOf(
    [cfg('aws_lambda_function.f', 'aws_lambda_function', { environment: [{ variables: refs('local.env') }] }), cfg('aws_ssm_parameter.parent', 'aws_ssm_parameter'), cfg('aws_ssm_parameter.child', 'aws_ssm_parameter')],
    [val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f', environment: [{ variables: { P: '/app/db/password' } }] }), val('aws_ssm_parameter.parent', 'aws_ssm_parameter', { id: '/app/db' }), val('aws_ssm_parameter.child', 'aws_ssm_parameter', { id: '/app/db/password' })],
  );
  const found = referencesOf(extractFacts(plan)).concat(relatedOfId(extractFacts(plan), 'aws_lambda_function.f'));
  assert.ok(!found.includes('aws_ssm_parameter.parent'));
});

test('式で別のリソースを参照している属性は、そのリソースの識別子にしない', () => {
  const arn = 'arn:aws:lambda:ap-northeast-1:111111111111:function:target';
  const plan = planOf(
    [cfg('aws_lambda_function.caller', 'aws_lambda_function', { environment: [{ variables: refs('local.env') }] }), cfg('aws_lambda_function.target', 'aws_lambda_function'), cfg('aws_lambda_permission.p', 'aws_lambda_permission', { function_name: refs('aws_lambda_function.target.arn') })],
    [val('aws_lambda_function.caller', 'aws_lambda_function', { function_name: 'caller', environment: [{ variables: { T: arn } }] }), val('aws_lambda_function.target', 'aws_lambda_function', { function_name: 'target', arn }), val('aws_lambda_permission.p', 'aws_lambda_permission', { function_name: arn })],
  );
  const facts = extractFacts(plan);
  assert.ok(!referencesOf(facts).includes('aws_lambda_permission.p'));
  assert.ok(!relatedOfId(facts, 'aws_lambda_function.caller').includes('aws_lambda_permission.p'));
});

test('短い識別子で from が決まった線も推定にする', () => {
  const plan = planOf(
    [cfg('aws_sqs_queue.q', 'aws_sqs_queue'), cfg('aws_lambda_function.f', 'aws_lambda_function'), cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: refs('local.x'), function_name: refs('aws_lambda_function.f.arn') })],
    [val('aws_sqs_queue.q', 'aws_sqs_queue', { id: 'qshort' }), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f' }), val('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: 'qshort' })],
  );
  assert.ok(relationsOf(extractFacts(plan), 'flow').every((r) => r.basis === 'inferred'));
});

test('参照の一部だけ local で未確定なら、読めなかった参照に数える', () => {
  const plan = planOf(
    [cfg('aws_security_group.s', 'aws_security_group'), cfg('aws_instance.vm', 'aws_instance', { vpc_security_group_ids: refs('aws_security_group.s.id', 'local.extra') })],
    [val('aws_security_group.s', 'aws_security_group', { name: 's' }), val('aws_instance.vm', 'aws_instance', {})],
    { 'aws_instance.vm': { vpc_security_group_ids: true } },
  );
  assert.equal(extractFacts(plan).meta.unreadReferences, 1);
});

test('prior_state にだけあるデータソースも拾い、同じアドレスは planned_values の値を prior_state より優先する', () => {
  const plan = {
    configuration: {
      root_module: {
        resources: [cfg('aws_vpc.main', 'aws_vpc'), cfg('data.aws_vpc.shared', 'aws_vpc', {}, { mode: 'data' }), cfg('aws_subnet.a', 'aws_subnet', { vpc_id: refs('data.aws_vpc.shared.id', 'data.aws_vpc.shared') })],
      },
      provider_config: { aws: { expressions: { region: { constant_value: 'ap-northeast-1' } } } },
    },
    prior_state: { values: { root_module: { resources: [val('aws_vpc.main', 'aws_vpc', { id: 'vpc-1', cidr_block: '10.0.0.0/16' }), { ...val('data.aws_vpc.shared', 'aws_vpc', { id: 'vpc-2', cidr_block: '10.9.0.0/16' }), mode: 'data' }] } } },
    planned_values: { root_module: { resources: [val('aws_vpc.main', 'aws_vpc', { id: 'vpc-1', cidr_block: '10.1.0.0/16' }), val('aws_subnet.a', 'aws_subnet', { cidr_block: '10.9.1.0/24' })] } },
  };
  const facts = extractFacts(plan);
  const cidrOf = (id) => facts.resources.find((r) => r.id === id)?.values.cidr;
  assert.equal(cidrOf('aws_vpc.main'), '10.1.0.0/16');
  assert.equal(cidrOf('data.aws_vpc.shared'), '10.9.0.0/16');
  assert.deepEqual(targets(facts, 'in-network'), ['data.aws_vpc.shared']);
});

const flowsOf = (facts) => relationsOf(facts, 'flow').map((r) => `${r.from} -> ${r.to} ${r.basis}`).sort();

test('流れの向きはメッセージかリクエストの進む向き: キュー → 取りに行く Lambda、RDS Proxy → 認証情報のシークレット', () => {
  const plan = planOf(
    [
      cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
      cfg('aws_lambda_function.f', 'aws_lambda_function'),
      cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: refs('aws_sqs_queue.q.arn', 'aws_sqs_queue.q'), function_name: refs('aws_lambda_function.f.arn', 'aws_lambda_function.f') }),
      cfg('aws_secretsmanager_secret.s', 'aws_secretsmanager_secret'),
      cfg('aws_db_proxy.p', 'aws_db_proxy', { auth: [{ secret_arn: refs('aws_secretsmanager_secret.s.arn', 'aws_secretsmanager_secret.s') }] }),
    ],
    [val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'q' }), val('aws_lambda_function.f', 'aws_lambda_function', { function_name: 'f' }), val('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping'), val('aws_secretsmanager_secret.s', 'aws_secretsmanager_secret', { name: 's' }), val('aws_db_proxy.p', 'aws_db_proxy', { name: 'p' })],
  );
  assert.deepEqual(flowsOf(extractFacts(plan)), ['aws_db_proxy.p -> aws_secretsmanager_secret.s declared', 'aws_sqs_queue.q -> aws_lambda_function.f declared']);
});

test('event source mapping の相手を 1 組に絞れないときは、候補すべてを推定として出す', () => {
  const plan = planOf(
    [
      cfg('aws_sqs_queue.q', 'aws_sqs_queue'),
      cfg('aws_lambda_function.a', 'aws_lambda_function'),
      cfg('aws_lambda_function.b', 'aws_lambda_function'),
      cfg('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping', { event_source_arn: refs('aws_sqs_queue.q.arn', 'aws_sqs_queue.q'), function_name: refs('aws_lambda_function.a.arn', 'aws_lambda_function.a', 'aws_lambda_function.b.arn', 'aws_lambda_function.b') }),
    ],
    [val('aws_sqs_queue.q', 'aws_sqs_queue', { name: 'q' }), val('aws_lambda_function.a', 'aws_lambda_function', { function_name: 'a' }), val('aws_lambda_function.b', 'aws_lambda_function', { function_name: 'b' }), val('aws_lambda_event_source_mapping.m', 'aws_lambda_event_source_mapping')],
  );
  assert.deepEqual(flowsOf(extractFacts(plan)), ['aws_sqs_queue.q -> aws_lambda_function.a inferred', 'aws_sqs_queue.q -> aws_lambda_function.b inferred']);
});

test('「self なら自分の SG、そうでなければ指定の SG」と書いたルールは、自分以外の候補があれば自分を送信元にしない', () => {
  const ruleOf = (references) => cfg('aws_security_group_rule.r', 'aws_security_group_rule', { security_group_id: refs('aws_security_group.a.id', 'aws_security_group.a'), source_security_group_id: refs(...references) });
  const planWith = (references) =>
    planOf(
      [cfg('aws_security_group.a', 'aws_security_group'), cfg('aws_security_group.b', 'aws_security_group'), ruleOf(references)],
      [val('aws_security_group.a', 'aws_security_group'), val('aws_security_group.b', 'aws_security_group'), val('aws_security_group_rule.r', 'aws_security_group_rule', { type: 'ingress', protocol: 'tcp', from_port: 443, to_port: 443 })],
      { 'aws_security_group_rule.r': { security_group_id: true, source_security_group_id: true } },
    );
  const sources = (facts) => relationsOf(facts, 'firewall-allow').map((r) => r.from).sort();
  assert.deepEqual(sources(extractFacts(planWith(['aws_security_group.a.id', 'aws_security_group.a', 'aws_security_group.b.id', 'aws_security_group.b']))), ['aws_security_group.b']);
  assert.deepEqual(sources(extractFacts(planWith(['aws_security_group.a.id', 'aws_security_group.a']))), ['aws_security_group.a']);
});
