// ソースが無いとき（plan の JSON だけ）の参照の解決。locals の中身、dynamic の式、添字のテンプレートは plan に入らない。
//   値が読めるとき       : 属性の値に書かれた識別子で決める（事実）
//   値が未確定のとき     : 候補が 1 つだけ、または名前にキーを含むものを推定にする
//   それでも決まらないとき : 線を作らず、読めなかった参照の数を残す
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from './facts.mjs';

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

test('local を通る参照は、値の識別子で決める。basis は推定にしない', () => {
  const plan = planOf([cfg('aws_vpc.main', 'aws_vpc'), cfg('aws_vpc.other', 'aws_vpc'), cfg('aws_subnet.a', 'aws_subnet', { vpc_id: refs('local.vpc_id') })], [VPC, val('aws_vpc.other', 'aws_vpc', { id: 'vpc-0def456' }), val('aws_subnet.a', 'aws_subnet', { vpc_id: 'vpc-0abc123', cidr_block: '10.0.1.0/24' })]);
  const facts = extractFacts(plan);
  assert.deepEqual(targets(facts, 'in-network'), ['aws_vpc.main']);
  assert.equal(relationsOf(facts, 'in-network')[0].basis, 'declared');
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
