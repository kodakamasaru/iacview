import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../extract/facts.mjs';
import { deriveModel } from '../../model.mjs';
import { cfg, makePlan, refs, relation, val } from '../../../../test/support/inputs/model.mjs';

const REGION = 'region:ap-northeast-1';
const TIER = 'tier:aws_vpc.v:aws_subnet.app';
const FN = 'aws_lambda_function.fn';
const DB = 'aws_db_instance.db';
const BUCKET = 'aws_s3_bucket.bucket';
const API = 'aws_apigatewayv2_api.api';
const RUNS_AS = `runs-as:${FN}->aws_iam_role.role`;
const GRANT = `grant:aws_iam_role.role->${BUCKET}@aws_iam_role_policy.role`;

const sgRef = (name) => refs(`aws_security_group.${name}.id`, `aws_security_group.${name}`);
const vpcRef = refs('aws_vpc.v.id', 'aws_vpc.v');
const pair = (address, type, expressions = {}, values = {}) => [cfg(address, type, expressions), val(address, type, values)];
const planOf = (...pairs) => makePlan({ root: { resources: pairs.map((p) => p[0]) }, planned: pairs.map((p) => p[1]) });
const policyOf = (statements) => JSON.stringify({ Statement: statements.map(([Action, Resource]) => ({ Effect: 'Allow', Action, Resource })) });
const roleFor = (name, statements) => [
  pair(`aws_iam_role.${name}`, 'aws_iam_role', {}, { name, assume_role_policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] }) }),
  pair(`aws_iam_role_policy.${name}`, 'aws_iam_role_policy', { role: refs(`aws_iam_role.${name}.id`, `aws_iam_role.${name}`) }, { policy: policyOf(statements) }),
];
const inVpc = (sg) => ({ vpc_config: [{ subnet_ids: refs('aws_subnet.app.id', 'aws_subnet.app'), security_group_ids: sgRef(sg) }] });
const network = [
  pair('aws_vpc.v', 'aws_vpc', {}, { cidr_block: '10.0.0.0/16' }),
  pair('aws_subnet.app', 'aws_subnet', { vpc_id: vpcRef }, { cidr_block: '10.0.1.0/24' }),
];
const sg = (name, extra = {}) => pair(`aws_security_group.${name}`, 'aws_security_group', { vpc_id: vpcRef }, { id: `sg-${name}`, name, egress: [{ protocol: '-1', from_port: 0, to_port: 0, cidr_blocks: ['0.0.0.0/0'], security_groups: [] }], ...extra });

function mainPlan({ buckets = ['bucket'], broad = [], dbReference = true } = {}) {
  return planOf(
    ...network,
    sg('fn'),
    sg('db'),
    pair('aws_vpc_security_group_ingress_rule.db', 'aws_vpc_security_group_ingress_rule', { security_group_id: sgRef('db'), referenced_security_group_id: sgRef('fn') }, { ip_protocol: 'tcp', from_port: 5432, to_port: 5432, referenced_security_group_id: 'sg-fn' }),
    ...roleFor('role', [['s3:PutObject', buckets.map((b) => `arn:aws:s3:::${b}/*`)], ...broad.map((action) => [action, '*'])]),
    pair('aws_lambda_function.fn', 'aws_lambda_function', { role: refs('aws_iam_role.role.arn', 'aws_iam_role.role'), environment: [{ variables: refs(...(dbReference ? ['aws_db_instance.db.address', 'aws_db_instance.db'] : []), ...buckets.flatMap((b) => [`aws_s3_bucket.${b}.bucket`, `aws_s3_bucket.${b}`])) }], ...inVpc('fn') }, { function_name: 'fn' }),
    pair('aws_db_subnet_group.db', 'aws_db_subnet_group', { subnet_ids: refs('aws_subnet.app.id', 'aws_subnet.app') }),
    pair('aws_db_instance.db', 'aws_db_instance', { db_subnet_group_name: refs('aws_db_subnet_group.db.name', 'aws_db_subnet_group.db'), vpc_security_group_ids: sgRef('db') }, { identifier: 'db' }),
    ...buckets.map((b) => pair(`aws_s3_bucket.${b}`, 'aws_s3_bucket', {}, { bucket: b })),
    pair('aws_apigatewayv2_api.api', 'aws_apigatewayv2_api', {}, { name: 'api' }),
    pair('aws_apigatewayv2_integration.i', 'aws_apigatewayv2_integration', { api_id: refs('aws_apigatewayv2_api.api.id', 'aws_apigatewayv2_api.api'), integration_uri: refs('aws_lambda_function.fn.invoke_arn', 'aws_lambda_function.fn') }),
    pair('aws_lambda_permission.api', 'aws_lambda_permission', { function_name: refs('aws_lambda_function.fn.function_name', 'aws_lambda_function.fn'), source_arn: refs('aws_apigatewayv2_api.api.execution_arn', 'aws_apigatewayv2_api.api') }, { principal: 'apigateway.amazonaws.com', action: 'lambda:InvokeFunction' }),
    pair('aws_iam_role.admin', 'aws_iam_role', {}, { name: 'admin' }),
    pair('aws_iam_role_policy_attachment.admin', 'aws_iam_role_policy_attachment', { role: refs('aws_iam_role.admin.name', 'aws_iam_role.admin') }, { policy_arn: 'arn:aws:iam::aws:policy/ReadOnlyAccess' }),
    pair('aws_sns_topic.topic', 'aws_sns_topic', {}, { name: 'topic' }),
    pair('aws_sns_topic.topic2', 'aws_sns_topic', {}, { name: 'topic2' }),
    pair('aws_sqs_queue.queue', 'aws_sqs_queue', {}, { name: 'queue' }),
  );
}

const unifiedOf = (facts) => deriveModel(facts).views.unified;
const unified = unifiedOf(extractFacts(mainPlan()));
const edgeOf = (u, id) => u.edges.find((e) => e.id === id);

test('配置は NW の枠を使い、VPC の外のリソースは Region の枠に入れる', () => {
  assert.equal(unified.parents[FN], TIER);
  assert.equal(unified.parents[BUCKET], REGION);
  assert.equal(unified.parents[API], REGION);
  assert.equal(unified.parents.internet, undefined);
});

test('ロールと管理ポリシーはノードにせず、「使う側 → リソース」の権限の線に畳む', () => {
  assert.ok(!unified.nodes.includes('aws_iam_role.role'));
  assert.ok(!unified.nodes.includes('aws_iam_role.admin'));
  assert.ok(!unified.nodes.some((id) => id.startsWith('preset:')));
  const perm = unified.edges.find((x) => x.layer === 'permission' && x.source === FN && x.target === BUCKET);
  assert.ok(perm, 'fn -> bucket の権限の線');
  assert.equal(perm.label, 's3:PutObject');
  assert.deepEqual(perm.via, [RUNS_AS, GRANT]);
  assert.ok(unified.edges.some((x) => x.layer === 'permission' && x.source === API && x.target === FN));
});

test('線にはレイヤーが付き、ID は重複しない', () => {
  assert.deepEqual([...new Set(unified.edges.map((x) => x.layer))].sort(), ['data', 'network', 'permission']);
  assert.equal(new Set(unified.edges.map((x) => x.id)).size, unified.edges.length);
  assert.ok(unified.edges.every((x) => unified.nodes.includes(x.source) && unified.nodes.includes(x.target)));
});

test('VPC の外のリソースは、同じ種類が複数あれば種類（サービス）ごとの枠にまとめる。中身がすべて孤立していれば最初は畳む', () => {
  const model = deriveModel(extractFacts(mainPlan()));
  const u = model.views.unified;
  const sns = u.parents['aws_sns_topic.topic'];
  assert.ok(u.nodes.includes('aws_sns_topic.topic') && u.nodes.includes(sns));
  assert.equal(u.parents['aws_sns_topic.topic2'], sns);
  assert.equal(u.parents[sns], REGION);
  assert.deepEqual(u.collapsed, [sns]);
  assert.deepEqual(u.serviceFrames, [sns]);
  const frame = model.nodes.find((n) => n.id === sns);
  assert.deepEqual([frame.kind, frame.type, frame.name, frame.attrs, frame.settings], ['SNS', 'aws_sns_topic', '2 個', {}, []]);
  assert.equal(u.parents['aws_sqs_queue.queue'], REGION);
});

test('線でつながっているリソースも、種類ごとの枠に入れる（畳まない）', () => {
  const u = unifiedOf(extractFacts(mainPlan({ buckets: ['bucket', 'bucket2'] })));
  const s3 = u.parents[BUCKET];
  assert.notEqual(s3, REGION);
  assert.equal(u.parents['aws_s3_bucket.bucket2'], s3);
  assert.ok(!u.collapsed.includes(s3));
});

test('並び順: 置き場所とサービスの枠の中は、接続元 → SG → ロール → 名前 の順に並べる（枠は増やさない）', () => {
  const fn = (name, extra = {}) => pair(`aws_lambda_function.${name}`, 'aws_lambda_function', { ...inVpc(name === 'batch' ? 'batch' : 'app'), ...extra }, { function_name: name });
  const plan = planOf(
    ...network,
    sg('app'),
    sg('batch'),
    ...roleFor('app', [['sqs:SendMessage', 'arn:aws:sqs:ap-northeast-1:123456789012:q']]),
    fn('api', { role: refs('aws_iam_role.app.arn', 'aws_iam_role.app'), environment: [{ variables: refs('aws_sqs_queue.q.url', 'aws_sqs_queue.q') }] }),
    fn('worker', { role: refs('aws_iam_role.app.arn', 'aws_iam_role.app') }),
    fn('batch', { role: refs('aws_iam_role.app.arn', 'aws_iam_role.app') }),
    fn('alpha', { role: refs('aws_iam_role.app.arn', 'aws_iam_role.app') }),
    pair('aws_sqs_queue.q', 'aws_sqs_queue', {}, { name: 'q', arn: 'arn:aws:sqs:ap-northeast-1:123456789012:q' }),
    pair('aws_lambda_event_source_mapping.worker', 'aws_lambda_event_source_mapping', { event_source_arn: refs('aws_sqs_queue.q.arn', 'aws_sqs_queue.q'), function_name: refs('aws_lambda_function.worker.arn', 'aws_lambda_function.worker') }),
    pair('aws_apigatewayv2_api.gw', 'aws_apigatewayv2_api', {}, { name: 'gw' }),
    pair('aws_apigatewayv2_integration.gw', 'aws_apigatewayv2_integration', { api_id: refs('aws_apigatewayv2_api.gw.id', 'aws_apigatewayv2_api.gw'), integration_uri: refs('aws_lambda_function.api.invoke_arn', 'aws_lambda_function.api') }),
  );
  const u = unifiedOf(extractFacts(plan));
  const lambdas = ['api', 'worker', 'alpha', 'batch'].map((name) => `aws_lambda_function.${name}`);
  const frame = u.parents['aws_lambda_function.api'];
  assert.deepEqual(lambdas.map((id) => u.parents[id]), [frame, frame, frame, frame]);
  assert.equal(u.parents[frame], TIER);
  assert.ok(!Object.values(u.parents).some((p) => /^(sg|role|flow):/.test(p)));
  assert.deepEqual(u.nodes.filter((id) => lambdas.includes(id)), lambdas);
});

test('権限の線は「使う側 → ロール」と「ロール → 相手」の両方を根拠に持ち、確度は不確かなほうに合わせる', () => {
  const facts = extractFacts(mainPlan());
  const estimated = { ...facts, relations: facts.relations.map((r) => (r.id === GRANT ? { ...r, basis: 'inferred' } : r)) };
  const perm = edgeOf(unifiedOf(estimated), `perm:${FN}->${BUCKET}`);
  assert.deepEqual(perm.via, [RUNS_AS, GRANT]);
  assert.equal(perm.basis, 'inferred');
  assert.equal(perm.inferred, true);
});

test('データの流れの線が、同じ2点間の権限・ネットワークの線の根拠をすべて含むときは、その線に coveredBy を付ける', () => {
  assert.deepEqual(edgeOf(unified, `perm:${FN}->${BUCKET}`).coveredBy, [`flow:${FN}->${BUCKET}`]);
  assert.deepEqual(edgeOf(unified, `firewall:${FN}->${DB}`).coveredBy, [`flow:${FN}->${DB}`]);
  assert.equal(edgeOf(unified, `rp:${API}->${FN}`).coveredBy, undefined);
  assert.ok(unified.edges.filter((x) => x.layer === 'data').every((x) => x.coveredBy === undefined));
});

test('通信許可の線は、同じ向きの流れが使うポートとちょうど同じときだけ含める。食い違い・許可が広い・逆向きは両方描く', () => {
  const base = extractFacts(mainPlan({ dbReference: false }));
  const tcp = (from, to = from) => ({ protocol: 'tcp', from, to });
  const coverage = (flows, { allowed = tcp(5432) } = {}) => {
    const relations = base.relations.map((r) => (r.type === 'firewall-allow' ? { ...r, detail: { ...r.detail, ports: allowed } } : r));
    const added = flows.map(([source, target, ports], i) => ({ ...relation('flow', source, target, { label: 'TCP', ...(ports ? { ports } : {}) }), id: `flow:${source}->${target}#${i}` }));
    const u = unifiedOf({ ...base, relations: [...relations, ...added] });
    return { allow: edgeOf(u, `firewall:${FN}->${DB}`), flows: u.edges.filter((x) => x.layer === 'data' && [x.source, x.target].includes(DB)) };
  };
  const same = coverage([[FN, DB, tcp(5432)]]);
  assert.deepEqual(same.allow.coveredBy, same.flows.map((x) => x.id));
  assert.ok(same.flows[0].evidence.some((x) => x.text?.includes('通信許可')));
  assert.equal(coverage([[FN, DB, tcp(3306)]]).allow.coveredBy, undefined);
  assert.equal(coverage([[FN, DB, tcp(5432)]], { allowed: tcp(0, 65535) }).allow.coveredBy, undefined);
  assert.equal(coverage([[DB, FN, tcp(5432)]]).allow.coveredBy, undefined);
  assert.equal(coverage([[FN, DB, undefined]]).allow.coveredBy, undefined);
  assert.equal(coverage([[FN, DB, tcp(5432)], [FN, DB, tcp(9090)]]).allow.coveredBy, undefined);
});

test('全リソース許可は、枠があれば枠へ、1つだけならそのリソースへ線を引く。図に無いサービスと AWS 全体はノードにも線にもしない', () => {
  const u = unifiedOf(extractFacts(mainPlan({ broad: ['sns:Publish', 's3:GetObject', 'ses:SendEmail', '*'] })));
  const broadEdges = u.edges.filter((x) => x.kind === 'allow-broad');
  assert.ok(broadEdges.every((x) => x.layer === 'permission'), 'IAM 許可と同じレイヤー');
  const snsFrame = u.parents['aws_sns_topic.topic'];
  assert.ok(snsFrame.startsWith('svc:'), 'SNS は2つあるので種類の枠に入る');
  assert.deepEqual(broadEdges.map((x) => `${x.source} -> ${x.target}`).sort(), [`${FN} -> ${snsFrame}`, `${FN} -> ${BUCKET}`].sort());
  const toBucket = broadEdges.find((x) => x.target === BUCKET);
  assert.equal(toBucket.via[0], RUNS_AS);
  assert.ok(toBucket.via.slice(1).every((id) => id.startsWith('grant:aws_iam_role.role->any:*')));
  assert.deepEqual(u.nodes.filter((id) => id.startsWith('all:')), []);
  assert.deepEqual(Object.values(u.parents).filter((id) => id.startsWith('all:')), []);
});
