// Pulumi の入口。model/fixtures/pulumi/ は、実際の pulumi の出力（stackTrace と sourcePosition だけを除いた）。
//   base/   model/fixtures/style/base/main.tf を Pulumi YAML で書いたもの（Pulumi.yaml）。pulumi 3.273、pulumi-aws 7.52.1、moto に up
//   mixed/  コンポーネント、複数のプロバイダ、MaxItems 1 のブロックを使う JS のプログラム（index.js）。同じく moto に up
//   gcp/    ダミーの認証情報の preview（クラウドへの通信は遮断）
// 「手書き」と書いたテストの入力は、実際の出力ではない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { evaluate } from '../../../evaluate/evaluate.mjs';
import { scanStack } from '../../terraform/source.mjs';
import { readStack } from '../load.mjs';
import { recordsToPlan } from './stack.mjs';
import { pulumi } from './index.mjs';
import { translationOf } from './translate.mjs';

const path = (relative) => fileURLToPath(new URL(`../../../fixtures/${relative}`, import.meta.url));
const readJson = (relative) => JSON.parse(readFileSync(path(relative), 'utf8'));

function resultOf({ plan, sources = {}, ...scanned }) {
  const facts = extractFacts(plan, sources, scanned);
  const nameOf = (id) => facts.resources.find((r) => r.id === id)?.displayName ?? id;
  return {
    facts,
    findings: evaluate(facts).map((x) => `${x.severity} ${x.rule} ${nameOf(x.target)} ${x.message}`).sort(),
    exposure: facts.resources.filter((r) => r.exposure).map((r) => `${r.displayName} ${r.exposure}`).sort(),
    relations: facts.relations.map((r) => `${r.type} ${nameOf(r.from)} ${nameOf(r.to)}`).sort(),
  };
}

const compared = ({ findings, exposure }) => ({ findings, exposure });
const read = (relative) => readStack(path(relative));
const resource = (plan, address) => plan.planned_values.root_module.resources.find((r) => r.address === address);
const config = (plan, address) => plan.configuration.root_module.resources.find((r) => r.address === address);

// 適用済みの状態は値がすべて確定している。ソースまで読んだ Terraform の結果と比べる
const terraformWithSource = resultOf({ plan: readJson('style/base/plan.json'), ...scanStack(path('style/base')) });
// preview はソースを読まない。ソースを読まない Terraform の plan と比べる
const terraformPlanOnly = resultOf({ plan: readJson('style/base/plan.json') });

test('stack export: Terraform と同じ指摘と公開の状態になる', () => {
  assert.deepEqual(compared(resultOf(read('pulumi/base/export.json'))), compared(terraformWithSource));
  assert.equal(terraformWithSource.findings.length, 5);
});

test('preview --show-sames: 適用済みのスタックなら、stack export と同じ', () => {
  assert.deepEqual(compared(resultOf(read('pulumi/base/preview-sames.json'))), compared(terraformWithSource));
});

test('preview: 適用前は値が未確定で、ソースを読まない Terraform の plan と同じ指摘と関係になる', () => {
  const result = resultOf(read('pulumi/base/preview.json'));
  assert.deepEqual(compared(result), compared(terraformPlanOnly));
  assert.deepEqual(result.relations, terraformPlanOnly.relations);
  assert.ok(result.exposure.includes('style-data unknown'));
});

test('ファイルの中身で入口を判別する', () => {
  const detect = (doc) => pulumi.detect({ doc });
  assert.equal(detect(readJson('pulumi/base/export.json')), true);
  assert.equal(detect(readJson('pulumi/base/preview.json')), true);
  assert.equal(detect(readJson('style/base/plan.json')), false);
  assert.equal(detect(null), false);
  assert.equal(detect({ steps: [] }), false);
  assert.equal(read('pulumi/base/export.json').plan.generated_from, 'pulumi stack export');
  assert.equal(read('pulumi/base/preview.json').plan.generated_from, 'pulumi preview --json');
  assert.equal(read('style/base/plan.json').plan.format_version, '1.2');
});

test('バックエンドのチェックポイントの形も読む（手書き）', () => {
  const { resources, manifest } = readJson('pulumi/base/export.json').deployment;
  assert.ok(pulumi.detect({ doc: { version: 3, checkpoint: { stack: 'dev', latest: { manifest, resources } } } }));
  const { plan } = pulumi.read({ doc: { version: 3, checkpoint: { stack: 'dev', latest: { manifest, resources } } } });
  assert.ok(resource(plan, 'aws_vpc.v'));
});

test('CLI: stack export から model.json ができる', () => {
  const cli = fileURLToPath(new URL('../../../cli.mjs', import.meta.url));
  const model = JSON.parse(execFileSync('node', [cli, 'model', path('pulumi/base/export.json')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.ok(model.nodes.some((n) => n.id === 'aws_instance.web'));
  assert.ok(model.findings.some((f) => f.rule === 'internet-reachable'));
});

test('propertyDependencies は属性ごとの参照になり、ネストしたブロックは値で位置を決める', () => {
  const { plan } = read('pulumi/base/export.json');
  assert.deepEqual(config(plan, 'aws_route_table.pub').expressions.vpc_id.references, ['aws_vpc.v']);
  assert.deepEqual(config(plan, 'aws_route_table.pub').expressions.route[0].gateway_id.references, ['aws_internet_gateway.i']);
  assert.equal(config(plan, 'aws_route_table.pub').expressions.route[0].cidr_block.constant_value, '0.0.0.0/0');
  assert.equal(config(plan, 'aws_route_table.pub').expressions.route[0].cidr_block.references, undefined);
  assert.deepEqual(config(plan, 'aws_iam_role_policy.wide').expressions.policy.references, ['aws_s3_bucket.b']);
});

test('値が未確定のときは、未確定の葉に参照を付ける', () => {
  const { plan } = read('pulumi/base/preview.json');
  assert.deepEqual(config(plan, 'aws_route_table.pub').expressions.route[0].gateway_id.references, ['aws_internet_gateway.i']);
  const change = plan.resource_changes.find((c) => c.address === 'aws_route_table.pub');
  assert.deepEqual(change.change.after_unknown, { route: [{ gateway_id: true }], vpc_id: true });
  assert.equal(resource(plan, 'aws_route_table.pub').values.vpc_id, undefined);
});

test('dependencies は配線の根拠にしない（手書き）', () => {
  const plan = recordsToPlan(
    [
      { urn: 'urn:pulumi:d::p::aws:s3/bucket:Bucket::b', type: 'aws:s3/bucket:Bucket', custom: true, inputs: {}, outputs: { id: 'bucket-1' } },
      {
        urn: 'urn:pulumi:d::p::aws:sqs/queue:Queue::q',
        type: 'aws:sqs/queue:Queue',
        custom: true,
        inputs: { name: 'q' },
        dependencies: ['urn:pulumi:d::p::aws:s3/bucket:Bucket::b'],
        propertyDependencies: { name: [] },
      },
    ],
    { generatedFrom: 'test' },
  );
  assert.deepEqual(config(plan, 'aws_sqs_queue.q').expressions, { name: { constant_value: 'q' } });
});

test('秘密の値は伏せ、平文を中間形に入れない', () => {
  const { plan } = read('pulumi/base/export.json');
  assert.equal(resource(plan, 'aws_db_instance.d').values.password, '(sensitive)');
  assert.equal('constant_value' in config(plan, 'aws_db_instance.d').expressions.password, false);
  assert.equal(resource(read('pulumi/base/preview.json').plan, 'aws_db_instance.d').values.password, '(sensitive)');
  assert.equal(resource(read('pulumi/mixed/export.json').plan, 'aws_ssm_parameter.p').values.value, '(sensitive)');
  // --show-secrets の形は実際の出力と同じ（手書き）
  const secret = { '4dabf18193072939515e22adb298388d': '1b47061264138c4ac30d75fd1eb44270', plaintext: '"hunter2-secret"' };
  const shown = recordsToPlan([{ urn: 'urn:pulumi:d::p::aws:rds/instance:Instance::d', type: 'aws:rds/instance:Instance', custom: true, inputs: { password: secret }, outputs: { password: secret } }], { generatedFrom: 'test' });
  assert.equal(JSON.stringify(shown).includes('hunter2'), false);
});

test('--show-secrets の平文が秘密でない属性にも書かれていたら伏せ、平文を値として残さない', () => {
  const secret = (plaintext) => ({ '4dabf18193072939515e22adb298388d': '1b47061264138c4ac30d75fd1eb44270', plaintext });
  const outputs = { name: 'f', description: 'url canary-plain-text canary-inner-json', environment: { variables: { A: secret('"canary-plain-text"'), B: secret('{"p":"canary-inner-json"}') } } };
  const doc = { deployment: { resources: [{ urn: 'urn:pulumi:d::p::aws:lambda/function:Function::f', id: 'f', type: 'aws:lambda/function:Function', custom: true, inputs: {}, outputs }] } };
  const { plan, sources } = pulumi.read({ doc });
  const text = JSON.stringify(extractFacts(plan, sources));
  assert.equal(text.includes('canary'), false);
  assert.equal(text.includes('url ********'), true);
});

test('プロバイダの認証情報は、preview の config からも入れない', () => {
  const { plan } = read('pulumi/mixed/preview.json');
  assert.equal('constant_value' in plan.configuration.provider_config.aws.expressions.access_key, false);
  assert.equal('constant_value' in plan.configuration.provider_config.aws.expressions.secret_key, false);
  assert.equal(plan.configuration.provider_config.aws.expressions.region.constant_value, 'ap-northeast-1');
});

test('プロバイダからリージョンとアカウントを読む。コンポーネントはノードにしない', () => {
  for (const file of ['export', 'preview']) {
    const { facts } = resultOf(read(`pulumi/mixed/${file}.json`));
    assert.equal(facts.meta.region, 'ap-northeast-1');
    assert.deepEqual(facts.meta.accounts, { 111122223333: 'virginia' });
    const east = facts.resources.find((r) => r.id === 'aws_s3_bucket.east');
    assert.equal(east.region, 'us-east-1');
    assert.equal(east.account, '111122223333');
    assert.equal(facts.resources.some((r) => r.type.startsWith('demo') || r.type.includes('pulumi')), false);
    assert.deepEqual(facts.meta.unsupported, {});
  }
});

test('論理名に使えない文字は置き換え、表示は元の名前のまま（手書き）', () => {
  const { plan } = read('pulumi/mixed/export.json');
  assert.equal(resource(plan, 'aws_iam_role.fn_role_1').name, 'fn.role/1');
  const unnamed = recordsToPlan([{ urn: 'urn:pulumi:d::p::aws:ecs/service:Service::a.b/c', type: 'aws:ecs/service:Service', custom: true, inputs: {} }], { generatedFrom: 'test' });
  const { facts } = resultOf({ plan: unnamed });
  assert.equal(facts.resources[0].id, 'aws_ecs_service.a_b_c');
  assert.equal(facts.resources[0].displayName, 'a.b/c');
});

test('種類の違う親の下で同じ論理名でも、別のアドレスになり、順番に依存しない', () => {
  for (const file of ['export', 'preview']) {
    const { plan } = read(`pulumi/mixed/${file}.json`);
    assert.equal(resource(plan, 'aws_vpc.a-vpc').values.tags.Name, 'a-vpc');
    assert.equal(resource(plan, 'aws_vpc.b-vpc').values.tags.Name, 'b-vpc');
    assert.deepEqual(config(plan, 'aws_subnet.a-subnet').expressions.vpc_id.references, ['aws_vpc.a-vpc']);
    assert.deepEqual(config(plan, 'aws_subnet.b-subnet').expressions.vpc_id.references, ['aws_vpc.b-vpc']);
  }
});

test('MaxItems 1 のブロックは配列にし、map のキーは変えない', () => {
  const { plan } = read('pulumi/mixed/export.json');
  const fn = resource(plan, 'aws_lambda_function.fn').values;
  assert.equal(fn.vpc_config.length, 1);
  assert.equal(fn.vpc_config[0].subnet_ids.length, 1);
  assert.equal(fn.environment[0].variables.plainKey, 'v');
  assert.equal(resource(plan, 'aws_vpc.a-vpc').values.tags.camelKey, 'x');
  assert.ok(fn.function_name.startsWith('fn-'));
  assert.deepEqual(config(plan, 'aws_lambda_function.fn').expressions.environment[0].variables.references, ['aws_sqs_queue.q']);
});

test('SG からの許可は、未確定でも確定でも同じ関係になる', () => {
  const allow = (file) => resultOf(read(`pulumi/mixed/${file}.json`)).facts.relations.filter((r) => r.type === 'firewall-allow').map((r) => `${r.from} ${r.to}`);
  assert.deepEqual(allow('export'), ['aws_security_group.lb aws_security_group.app']);
  assert.deepEqual(allow('preview'), allow('export'));
});

test('AWS の種類: 規則と例外', () => {
  const type = (token) => translationOf(token).type(token);
  assert.equal(type('aws:s3/bucket:Bucket'), 'aws_s3_bucket');
  assert.equal(type('aws:s3/bucketV2:BucketV2'), 'aws_s3_bucket');
  assert.equal(type('aws:ec2/securityGroup:SecurityGroup'), 'aws_security_group');
  assert.equal(type('aws:ec2/instance:Instance'), 'aws_instance');
  assert.equal(type('aws:rds/instance:Instance'), 'aws_db_instance');
  assert.equal(type('aws:lb/loadBalancer:LoadBalancer'), 'aws_lb');
  assert.equal(type('aws:alb/loadBalancer:LoadBalancer'), 'aws_alb');
  assert.equal(type('aws:applicationloadbalancing/loadBalancer:LoadBalancer'), 'aws_alb');
  assert.equal(type('aws:apigatewayv2/api:Api'), 'aws_apigatewayv2_api');
  assert.equal(type('aws:apigateway/restApi:RestApi'), 'aws_api_gateway_rest_api');
  assert.equal(type('aws:appsync/graphQLApi:GraphQLApi'), 'aws_appsync_graphql_api');
  assert.equal(type('aws:cloudwatch/eventRule:EventRule'), 'aws_cloudwatch_event_rule');
  assert.equal(type('aws:lambda/function:Function'), 'aws_lambda_function');
});

test('AWS の属性: 複数形と改名', () => {
  const aws = translationOf('aws:s3/bucket:Bucket');
  assert.equal(aws.attr('aws_route_table', 'routes', 'routes'), 'route');
  assert.equal(aws.attr('aws_lambda_function', 'name', 'name'), 'function_name');
  assert.equal(aws.attr('aws_lambda_function', 'code', 'code'), 'filename');
  assert.equal(aws.attr('aws_sqs_queue', 'name', 'name'), 'name');
  assert.equal(aws.attr('aws_instance', 'ipv6AddressCount', 'ipv6AddressCount'), 'ipv6_address_count');
  assert.equal(aws.attr('aws_lambda_function', 's3Bucket', 's3Bucket'), 's3_bucket');
});

test('GCP: 実際の preview の種類と属性', () => {
  const { plan } = read('pulumi/gcp/preview.json');
  assert.deepEqual(plan.planned_values.root_module.resources.map((r) => r.type).sort(), [
    'google_compute_firewall',
    'google_compute_instance',
    'google_compute_network',
    'google_compute_subnetwork',
    'google_storage_bucket',
    'google_storage_bucket_iam_member',
  ]);
  const vm = resource(plan, 'google_compute_instance.vm').values;
  assert.equal(vm.boot_disk[0].initialize_params[0].image, 'debian-cloud/debian-12');
  assert.deepEqual(vm.network_interface[0].access_config, [{}]);
  assert.deepEqual(vm.labels, { camelKey: 'v' });
  assert.deepEqual(resource(plan, 'google_compute_firewall.fw').values.allow, [{ ports: ['22'], protocol: 'tcp' }]);
  assert.deepEqual(config(plan, 'google_compute_instance.vm').expressions.network_interface[0].subnetwork.references, ['google_compute_subnetwork.sub']);
  assert.deepEqual(config(plan, 'google_storage_bucket_iam_member.public').expressions.bucket.references, ['google_storage_bucket.bucket']);
  assert.equal(plan.configuration.provider_config.google.expressions.region.constant_value, 'asia-northeast1');
  assert.equal(plan.configuration.root_module.resources[0].provider_config_key, 'google');
});

test('Azure の種類と属性（手書き。preview は認証が要り、実出力を取っていない）', () => {
  const type = (token) => translationOf(token).type(token);
  assert.equal(type('azure:core/resourceGroup:ResourceGroup'), 'azurerm_resource_group');
  assert.equal(type('azure:network/virtualNetwork:VirtualNetwork'), 'azurerm_virtual_network');
  assert.equal(type('azure:network/networkSecurityGroup:NetworkSecurityGroup'), 'azurerm_network_security_group');
  assert.equal(type('azure:storage/account:Account'), 'azurerm_storage_account');
  assert.equal(type('azure:compute/linuxVirtualMachine:LinuxVirtualMachine'), 'azurerm_linux_virtual_machine');
  const plan = recordsToPlan(
    [
      { urn: 'urn:pulumi:d::p::azure:core/resourceGroup:ResourceGroup::rg', type: 'azure:core/resourceGroup:ResourceGroup', custom: true, inputs: { location: 'japaneast' }, outputs: { id: '/subscriptions/0/resourceGroups/rg-1', name: 'rg-1' } },
      {
        urn: 'urn:pulumi:d::p::azure:network/networkSecurityGroup:NetworkSecurityGroup::sg',
        type: 'azure:network/networkSecurityGroup:NetworkSecurityGroup',
        custom: true,
        inputs: { resourceGroupName: 'rg-1', securityRules: [{ name: 'ssh', sourceAddressPrefix: '*', destinationPortRange: '22' }], tags: { camelKey: 'v' } },
        propertyDependencies: { resourceGroupName: ['urn:pulumi:d::p::azure:core/resourceGroup:ResourceGroup::rg'] },
      },
      {
        urn: 'urn:pulumi:d::p::azure:compute/linuxVirtualMachine:LinuxVirtualMachine::vm',
        type: 'azure:compute/linuxVirtualMachine:LinuxVirtualMachine',
        custom: true,
        inputs: { osDisk: { caching: 'ReadWrite' }, networkInterfaceIds: ['/nic/1'] },
      },
    ],
    { generatedFrom: 'test' },
  );
  const sg = resource(plan, 'azurerm_network_security_group.sg').values;
  assert.deepEqual(sg.security_rule, [{ name: 'ssh', source_address_prefix: '*', destination_port_range: '22' }]);
  assert.deepEqual(sg.tags, { camelKey: 'v' });
  assert.deepEqual(config(plan, 'azurerm_network_security_group.sg').expressions.resource_group_name.references, ['azurerm_resource_group.rg']);
  assert.deepEqual(resource(plan, 'azurerm_linux_virtual_machine.vm').values.os_disk, [{ caching: 'ReadWrite' }]);
});

test('aws-native と azure-native は捨てず、未対応の件数に残す（手書き）', () => {
  const plan = recordsToPlan(
    [
      { urn: 'urn:pulumi:d::p::aws-native:s3:Bucket::b', type: 'aws-native:s3:Bucket', custom: true, inputs: { bucketName: 'x' } },
      { urn: 'urn:pulumi:d::p::aws-native:lambda:Function::f', type: 'aws-native:lambda:Function', custom: true, inputs: {} },
      { urn: 'urn:pulumi:d::p::azure-native:storage:StorageAccount::s', type: 'azure-native:storage:StorageAccount', custom: true, inputs: {} },
      { urn: 'urn:pulumi:d::p::aws:ec2/vpc:Vpc::v', type: 'aws:ec2/vpc:Vpc', custom: true, inputs: { cidrBlock: '10.0.0.0/16' } },
    ],
    { generatedFrom: 'test' },
  );
  assert.deepEqual(resultOf({ plan }).facts.meta.unsupported, { 'aws-native_lambda_function': 1, 'aws-native_s3_bucket': 1, 'azure-native_storage_storage_account': 1 });
});

test('get で読んだものはデータソース、削除待ちは読まない（手書き）', () => {
  const urn = 'urn:pulumi:d::p::aws:ec2/vpc:Vpc::';
  const plan = pulumi.read({ doc: { version: 3, deployment: { resources: [
    { urn: `${urn}shared`, type: 'aws:ec2/vpc:Vpc', custom: true, external: true, id: 'vpc-1', outputs: { id: 'vpc-1' } },
    { urn: `${urn}old`, type: 'aws:ec2/vpc:Vpc', custom: true, delete: true, id: 'vpc-2', outputs: { id: 'vpc-2' } },
  ] } } }).plan;
  assert.deepEqual(plan.planned_values.root_module.resources.map((r) => `${r.mode} ${r.address}`), ['data data.aws_vpc.shared']);
});

test('--show-sames なしの preview は、読めなかった件数を残す', () => {
  const doc = readJson('pulumi/base/preview-sames.json');
  const steps = doc.steps.filter((s) => s.op !== 'same');
  const { unreadModules } = pulumi.read({ doc: { ...doc, steps } });
  assert.equal(unreadModules.length, 1);
});

test('更新の preview は、前の出力より新しい入力を使う（手書き）', () => {
  const urn = 'urn:pulumi:d::p::aws:ec2/instance:Instance::web';
  const state = (ami) => ({ urn, type: 'aws:ec2/instance:Instance', custom: true, inputs: { ami } });
  const doc = { steps: [{ op: 'update', urn, oldState: { ...state('ami-old'), outputs: { ami: 'ami-old', arn: 'arn:aws:ec2:::instance/i-1' } }, newState: state('ami-new') }], changeSummary: { update: 1 } };
  const { values } = resource(pulumi.read({ doc }).plan, 'aws_instance.web');
  assert.equal(values.ami, 'ami-new');
  assert.equal(values.arn, 'arn:aws:ec2:::instance/i-1');
});
