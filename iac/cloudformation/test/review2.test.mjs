import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readStack } from '../../load.mjs';
import { factsOfPath, readInput } from '../../../test/support/inputs/input.mjs';
import { templateFacts, templateObject, templateRead } from '../../../test/support/inputs/cfn-pulumi.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../test/fixtures/review/fix2-cfn/${name}`, import.meta.url));
const factsOf = (path) => factsOfPath(path);
const factsOfText = (text, name) => templateFacts(text, name);

const exposure = (facts, id) => facts.resources.find((r) => r.id === id).exposure;
const grants = (facts, role) => facts.relations.filter((r) => r.type === 'grant' && r.from === role).map((r) => `${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();
const relationKeys = (facts) => facts.relations.map((r) => `${r.type} ${r.from} ${r.to} ${JSON.stringify(r.detail?.scope ?? '')}`).sort();
const ROLE = 'Type: AWS::IAM::Role\n    Properties:\n      AssumeRolePolicyDocument: {Version: "2012-10-17", Statement: [{Effect: Allow, Principal: {Service: lambda.amazonaws.com}, Action: sts:AssumeRole}]}';

test('手書き if-role: 未確定の If と値の無い Ref のポリシーは、項目ごとでも列全体でも権限を残し範囲 unknown にする', () => {
  const facts = factsOf(fixture('conditions/if-role.yaml'));
  for (const role of ['R1', 'R2', 'R3', 'R4', 'R5']) {
    const found = grants(facts, `aws_iam_role.${role}`);
    assert.equal(found.length, 1, role);
    assert.match(found[0], /^(?:any:\*|preset:未確定のポリシー) unknown\/unknown$/, role);
  }
});

test('手書き: アカウントだけ未確定の顧客管理ポリシーの ARN も、権限を消さない', () => {
  const facts = factsOfText(`
Resources:
  R:
    ${ROLE}
      ManagedPolicyArns:
        - !Sub arn:aws:iam::\${AWS::AccountId}:policy/customer
`);
  assert.deepEqual(grants(facts, 'aws_iam_role.R'), ['preset:未確定のポリシー unknown/unknown']);
});

test('手書き: 未確定の部分を含む ARN は、広い名前のリソースに合わない', () => {
  const granted = (resource) =>
    grants(
      factsOfText(`
Resources:
  Archive:
    Type: AWS::S3::Bucket
    Properties: {BucketName: data-archive}
  R:
    ${ROLE}
      Policies:
        - PolicyName: p
          PolicyDocument:
            Statement:
              - {Effect: Allow, Action: s3:GetObject, Resource: ${resource}}
`),
      'aws_iam_role.R',
    );
  assert.deepEqual(granted('!Sub "arn:aws:s3:::data-${AWS::AccountId}/*"'), ['external:arn:aws:s3:::data-?/* pattern/listed']);
  assert.deepEqual(granted('"arn:aws:s3:::data-*/*"'), ['aws_s3_bucket.Archive pattern/listed']);
});

test('手書き: 読めるスタックの中のポリシーへの参照は、未読にせず中身を読む', () => {
  const facts = factsOfText(`
Parameters:
  Env: {Type: String}
Conditions:
  P: !Equals [!Ref Env, a]
Resources:
  T: {Type: AWS::SQS::Queue}
  A:
    Type: AWS::IAM::ManagedPolicy
    Properties:
      PolicyDocument: {Version: "2012-10-17", Statement: [{Effect: Allow, Action: sqs:SendMessage, Resource: !GetAtt T.Arn}]}
  B:
    Type: AWS::IAM::ManagedPolicy
    Properties:
      PolicyDocument: {Version: "2012-10-17", Statement: [{Effect: Allow, Action: sqs:ReceiveMessage, Resource: !GetAtt T.Arn}]}
  R:
    ${ROLE}
      ManagedPolicyArns: [!If [P, !Ref A, !Ref B]]
`);
  assert.deepEqual([...new Set(grants(facts, 'aws_iam_role.R'))], ['aws_sqs_queue.T listed/listed']);
});

test('手書き cust: 顧客管理ポリシーの ARN は、Terraform と同じ形の添付になる（grant は aws/iam.mjs の担当）', () => {
  const { plan } = readStack(fixture('cust.yaml'));
  const attachment = plan.planned_values.root_module.resources.find((r) => r.address === 'aws_iam_role_policy_attachment.R_managed_0');
  assert.equal(attachment.values.policy_arn, 'arn:aws:iam::123456789012:policy/customer-admin');
});

test('手書き if-block: オブジェクトの位置の未確定の If は private にしない', () => {
  const facts = factsOf(fixture('conditions/if-block.yaml'));
  assert.equal(exposure(facts, 'aws_ecs_service.Ecs'), 'unknown');
  assert.equal(exposure(facts, 'aws_instance.E3'), 'unknown');
  assert.ok(facts.relations.some((r) => r.type === 'in-subnet' && r.from === 'aws_ecs_service.Ecs' && r.to === 'aws_subnet.S'));
});

test('手書き if-role: PublicAccessBlockConfiguration の未確定の If は public と断定しない', () => {
  assert.equal(exposure(factsOf(fixture('conditions/if-role.yaml')), 'aws_s3_bucket.Bk'), 'unknown');
});

const INTERNAL_KEYS = new Set(['known', 'refs', 'text', 'open', 'inferred']);
const leakedKeys = (node, path = []) => {
  if (node == null || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => [...(INTERNAL_KEYS.has(key) && !Array.isArray(node) ? [[...path, key].join('.')] : []), ...leakedKeys(value, [...path, key])]);
};

for (const name of ['../../cloudformation/base.yaml', '../fix5-rest/sam-domain.yaml']) {
  test(`${name}: どの属性を未確定の式にしても、式の中身を値として読まない`, () => {
    const original = templateObject(fixture(name));
    const template = { ...original, Parameters: { ...original.Parameters, Unread: { Type: 'String' } } };
    const problems = [];
    let count = 0;
    for (const [id, resource] of Object.entries(template.Resources)) {
      for (const property of Object.keys(resource.Properties ?? {})) {
        const written = resource.Properties[property];
        for (const value of Array.isArray(written) ? [{ Ref: 'Unread' }, [{ Ref: 'Unread' }]] : [{ Ref: 'Unread' }]) {
          const copy = structuredClone(template);
          copy.Resources[id].Properties[property] = value;
          const { plan } = templateRead(JSON.stringify(copy, null, 1), fixture(name));
          const found = leakedKeys(plan.planned_values.root_module.resources.map((r) => r.values));
          count += 1;
          if (found.length) problems.push(`${id}.${property}: ${found.join(', ')}`);
        }
      }
    }
    assert.ok(count > 10);
    assert.deepEqual(problems, []);
  });
}

test('手書き: 入れ子の属性を Terraform のブロックの形にする（CodeBuild、EMR、Glue、VPN の添付）', () => {
  const { plan } = templateRead(`
Resources:
  Vpc:
    Type: AWS::EC2::VPC
    Properties: { CidrBlock: 10.0.0.0/16 }
  Build:
    Type: AWS::CodeBuild::Project
    Properties:
      Environment: { ComputeType: BUILD_GENERAL1_SMALL, Image: img, Type: LINUX_CONTAINER, EnvironmentVariables: [{ Name: STAGE, Value: prod }] }
  Emr:
    Type: AWS::EMR::Cluster
    Properties:
      Name: emr
      JobFlowRole: profile
      Instances: { Ec2SubnetId: subnet-1, EmrManagedMasterSecurityGroup: sg-1, EmrManagedSlaveSecurityGroup: sg-2, AdditionalMasterSecurityGroups: [sg-3] }
  Crawler:
    Type: AWS::Glue::Crawler
    Properties:
      Role: r
      Targets: { S3Targets: [{ Path: s3://b/p }], DynamoDBTargets: [{ Path: t }] }
  Vgw:
    Type: AWS::EC2::VPNGateway
    Properties: { Type: ipsec.1 }
  Attach:
    Type: AWS::EC2::VPCGatewayAttachment
    Properties: { VpcId: !Ref Vpc, VpnGatewayId: !Ref Vgw }
`);
  const values = (address) => plan.planned_values.root_module.resources.find((r) => r.address === address)?.values;
  assert.deepEqual(values('aws_codebuild_project.Build').environment[0].environment_variable, [{ name: 'STAGE', value: 'prod' }]);
  assert.deepEqual(values('aws_emr_cluster.Emr').ec2_attributes, [{ subnet_id: 'subnet-1', emr_managed_master_security_group: 'sg-1', emr_managed_slave_security_group: 'sg-2', additional_master_security_groups: ['sg-3'], instance_profile: 'profile' }]);
  assert.deepEqual(values('aws_glue_crawler.Crawler'), { role: 'r', s3_target: [{ path: 's3://b/p' }], dynamodb_target: [{ path: 't' }] });
  const attachment = plan.configuration.root_module.resources.find((r) => r.type === 'aws_vpn_gateway_attachment');
  assert.deepEqual([attachment.expressions.vpc_id.references, attachment.expressions.vpn_gateway_id.references], [['aws_vpc.Vpc.id'], ['aws_vpn_gateway.Vgw.id']]);
});

test('手書き: 読めない Body の統合は消さず、関数への参照を残す', () => {
  const facts = factsOfText(`
Parameters:
  Env: {Type: String}
Conditions:
  P: !Equals [!Ref Env, a]
Resources:
  Fn: {Type: AWS::Lambda::Function, Properties: {Runtime: python3.12, Handler: a.b, Role: arn:aws:iam::123456789012:role/x, Code: {S3Bucket: b, S3Key: k}}}
  Api:
    Type: AWS::ApiGatewayV2::Api
    Properties:
      Name: a
      Body: !If [P, {paths: {/a: {get: {x-amazon-apigateway-integration: {type: aws_proxy, uri: !GetAtt Fn.Arn}}}}}, !Ref AWS::NoValue]
`);
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.to === 'aws_lambda_function.Fn'));
});

test('手書き alias-url: エイリアスを指す関数 URL と Permission は関数に解決する', () => {
  const facts = factsOf(fixture('alias-url.yaml'));
  assert.equal(exposure(facts, 'aws_lambda_function.Fn'), 'public');
  assert.ok(facts.relations.some((r) => r.type === 'internet-access' && r.to === 'aws_lambda_function.Fn' && r.evidence[0].address === 'aws_lambda_permission.P'));
  assert.equal(exposure(facts, 'aws_lambda_function.Fn2'), 'public');
  assert.equal(facts.meta.unsupported.aws_lambda_alias, undefined);
});

test('手書き: ServiceToken は機密にせず、真偽値は伏せない', () => {
  const { plan } = readStack(fixture('num-secret.yaml'));
  const custom = plan.planned_values.root_module.resources.find((r) => r.name === 'C');
  assert.equal(custom.sensitive_values?.service_token, undefined);
  const db = templateRead('Resources:\n  Db: {Type: AWS::RDS::DBInstance, Properties: {DBInstanceClass: db.t3.micro, Engine: mysql, ManageMasterUserPassword: true}}\n').plan.planned_values.root_module.resources.find((r) => r.name === 'Db');
  assert.equal(db.values.manage_master_user_password, true);
  assert.equal(db.sensitive_values?.manage_master_user_password, undefined);
});

test('実展開 t16: 埋め込みの Connectors は実際の展開と同じ権限になる', () => {
  const facts = factsOf(fixture('sam/t16-embedded.yaml'));
  assert.deepEqual(relationKeys(facts), relationKeys(factsOf(fixture('sam/t16-embedded.expanded.json'))));
  assert.ok(grants(facts, 'aws_iam_role.FnRole').includes('aws_dynamodb_table.Tbl pattern/listed'));
});

test('手書き: 読めないコネクタは未読に記録する', () => {
  const facts = factsOfText(`
Transform: AWS::Serverless-2016-10-31
Resources:
  Fn:
    Type: AWS::Serverless::Function
    Connectors:
      C: {Properties: {Destination: {Id: Gone}, Permissions: [Read]}}
    Properties: {Runtime: python3.12, Handler: a.b, CodeUri: s3://b/k}
`);
  assert.deepEqual(facts.meta.unreadModules, ['template: SAM コネクタ FnC']);
});

test('手書き t17: ローカルの DefinitionUri と EventInvokeConfig の宛先を読む', () => {
  const facts = factsOf(fixture('step-functions/t17-sfn-local.yaml'));
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'aws_sfn_state_machine.Sm' && r.to === 'aws_lambda_function.Fn'));
  assert.ok(grants(facts, 'aws_iam_role.Fn2Role').includes('aws_sns_topic.Dest listed/listed'));
  assert.equal(facts.meta.unsupported.aws_lambda_function_event_invoke_config, 1);
  assert.deepEqual(facts.meta.unreadModules, []);
});

test('手書き: 読めない DefinitionUri と S3 の定義は未読に記録する', () => {
  const template = (uri) => `
Transform: AWS::Serverless-2016-10-31
Resources:
  Sm:
    Type: AWS::Serverless::StateMachine
    Properties: {DefinitionUri: ${uri}, Role: arn:aws:iam::123456789012:role/x}
`;
  assert.deepEqual(factsOfText(template('./gone.json')).meta.unreadModules, ['template: SAM Sm.DefinitionUri']);
  assert.deepEqual(factsOfText(template('s3://b/k.json')).meta.unreadModules, ['template: Sm.DefinitionS3Location']);
});

test('手書き t1: Globals.Api の PRIVATE は暗黙の API に効く', () => {
  assert.equal(exposure(factsOf(fixture('sam/t1-private-globals.yaml')), 'aws_api_gateway_rest_api.ServerlessRestApi'), 'private');
});

test('手書き t6: Condition が false の関数の暗黙の API は作らない', () => {
  assert.deepEqual(factsOf(fixture('conditions/t6-cond.yaml')).resources, []);
});

test('手書き: 暗黙の API の条件は、すべてのイベントの条件のどれかになる。条件の無いイベントがあれば無条件', () => {
  const template = (second) => `
Transform: AWS::Serverless-2016-10-31
Conditions:
  A: !Equals [a, b]
  B: !Equals [a, c]
Resources:
  F1:
    Type: AWS::Serverless::Function
    Condition: A
    Properties: {Runtime: python3.12, Handler: a.b, CodeUri: s3://b/k, Events: {G: {Type: Api, Properties: {Path: /a, Method: get}}}}
  F2:
    Type: AWS::Serverless::Function
    ${second}
    Properties: {Runtime: python3.12, Handler: a.b, CodeUri: s3://b/k, Events: {G: {Type: Api, Properties: {Path: /b, Method: get}}}}
`;
  const hasApi = (text) => factsOfText(text).resources.some((r) => r.id === 'aws_api_gateway_rest_api.ServerlessRestApi');
  assert.equal(hasApi(template('Condition: B')), false);
  assert.equal(hasApi(template('Metadata: {}')), true);
});

test('実展開 t2: DisableExecuteApiEndpoint は SAM でも、展開後の OpenAPI の定義でも効く', () => {
  for (const name of ['sam/t2-disable.yaml', 'sam/t2-disable.expanded.json']) {
    const facts = factsOf(fixture(name));
    assert.equal(exposure(facts, 'aws_api_gateway_rest_api.Api'), 'private', name);
    assert.equal(exposure(facts, 'aws_apigatewayv2_api.Http'), 'private', name);
  }
});

test('手書き t5: SqsSubscription のキューを作り、Schedule の Enabled: false を State にする', () => {
  const facts = factsOf(fixture('sam/t5-events.yaml'));
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'aws_sns_topic.T' && r.to === 'aws_sqs_queue.FnNQueue'));
  assert.ok(facts.relations.some((r) => r.type === 'flow' && r.from === 'aws_sqs_queue.FnNQueue' && r.to === 'aws_lambda_function.Fn'));
  const rule = readStack(fixture('sam/t5-events.yaml')).plan.planned_values.root_module.resources.find((r) => r.address === 'aws_cloudwatch_event_rule.FnSch2');
  assert.equal(rule.values.state, 'DISABLED');
  assert.equal(grants(facts, 'aws_iam_role.FnRole').filter((g) => g.startsWith('preset:AWSLambdaSQSQueueExecutionRole')).length, 1);
});

test('手書き t10: API の既定のオーソライザーをメソッドの authorization にする', () => {
  const { plan } = readStack(fixture('sam/t10-auth.yaml'));
  const method = plan.planned_values.root_module.resources.find((r) => r.type === 'aws_api_gateway_method');
  assert.equal(method.values.authorization, 'COGNITO_USER_POOLS');
});

test('手書き: 列全体の If の SAM ポリシーと、If の中のポリシーテンプレートも権限を残す', () => {
  const facts = factsOfText(`
Transform: AWS::Serverless-2016-10-31
Parameters:
  Env: {Type: String}
Conditions:
  P: !Equals [!Ref Env, a]
Resources:
  F1:
    Type: AWS::Serverless::Function
    Properties:
      Runtime: python3.12
      Handler: a.b
      CodeUri: s3://b/k
      Policies: !If [P, [{Version: "2012-10-17", Statement: [{Effect: Allow, Action: "*", Resource: "*"}]}], !Ref AWS::NoValue]
  F2:
    Type: AWS::Serverless::Function
    Properties:
      Runtime: python3.12
      Handler: a.b
      CodeUri: s3://b/k
      Policies:
        - !If [P, {DynamoDBReadPolicy: {TableName: x}}, !Ref AWS::NoValue]
`);
  for (const role of ['F1Role', 'F2Role']) assert.ok(grants(facts, `aws_iam_role.${role}`).includes('any:* unknown/unknown'), role);
});

test('手書き: 条件が確定する If の SAM ポリシーは、選ばれた枝だけを読む', () => {
  const facts = factsOfText(`
Transform: AWS::Serverless-2016-10-31
Conditions:
  Yes: !Equals [a, a]
Resources:
  Fn:
    Type: AWS::Serverless::Function
    Properties:
      Runtime: python3.12
      Handler: a.b
      CodeUri: s3://b/k
      Policies:
        - !If [Yes, {Version: "2012-10-17", Statement: [{Effect: Allow, Action: "*", Resource: "*"}]}, !Ref AWS::NoValue]
        - !If [Yes, !Ref AWS::NoValue, AmazonS3FullAccess]
`);
  assert.deepEqual(grants(facts, 'aws_iam_role.FnRole'), ['any:* all/all', 'preset:AWSLambdaBasicExecutionRole unknown/unknown']);
});

test('手書き: Fn::ForEach の上限を超えた集まりは未読に記録し、すぐに終わる', () => {
  const items = Array.from({ length: 60 }, (_, i) => `i${i}`);
  const nest = (names, depth = 0) => {
    const key = 'abcd'[depth];
    if (depth === 3) return { [`Fn::ForEach::${key.toUpperCase()}`]: [key, items, { [`Q${names}\${${key}}`]: { Type: 'AWS::SQS::Queue' } }] };
    return { [`Fn::ForEach::${key.toUpperCase()}`]: [key, items, nest(`${names}\${${key}}`, depth + 1)] };
  };
  const started = Date.now();
  const facts = factsOfText(JSON.stringify({ Transform: 'AWS::LanguageExtensions', Resources: nest('') }), 'bomb.json');
  assert.ok(Date.now() - started < 10000);
  assert.ok(facts.meta.unreadModules.length > 0);
  assert.ok(facts.meta.unreadModules.every((item) => item.startsWith('bomb: Fn::ForEach::')));
});

test('手書き bad: 循環する条件、名前、Export、ネストは落ちずに読めないものとして残す', () => {
  assert.deepEqual(factsOf(fixture('conditions/cyc-cond.yaml')).meta.unreadModules, ['cyc-cond: 循環 condition:A']);
  assert.deepEqual(factsOf(fixture('cyc-names.yaml')).meta.unreadModules, ['cyc-names: 循環 properties:A']);
  assert.deepEqual(factsOf(fixture('nested/self.yaml')).meta.unreadModules, ['self/N']);
  assert.deepEqual(factsOf(fixture('nested/ring-a.yaml')).meta.unreadModules, ['ring-a-N/N']);
  const facts = factsOfText(`
Resources:
  Q: {Type: AWS::SQS::Queue, Properties: {QueueName: !ImportValue a}}
Outputs:
  O:
    Value: x
    Export: {Name: !ImportValue a}
`);
  assert.equal(facts.resources.length, 1);
});

test('手書き secret-expr: 機密の属性は組み立てた式ごと伏せ、Secret と ECR のポリシーの公開を読む', () => {
  const facts = factsOf(fileURLToPath(new URL('../../../test/fixtures/review/fix4-final/secret-expr.yaml', import.meta.url)));
  assert.equal(JSON.stringify(facts).includes('SENTINELSUB'), false);
  assert.equal(JSON.stringify(facts).includes("'JOIN'"), false);
  assert.equal(exposure(facts, 'aws_secretsmanager_secret.S'), 'public');
  assert.equal(exposure(facts, 'aws_ecr_repository.R'), 'public');
  assert.deepEqual(facts.meta.unsupported, {});
});

test('名前の属性に読めない式の配列を書いても、それを参照する値に内部の形を出さない', () => {
  const template = `AWSTemplateFormatVersion: '2010-09-09'
Parameters:
  Env: { Type: String }
Resources:
  Bucket:
    Type: AWS::S3::Bucket
    Properties:
      BucketName: [!Ref Env]
  Policy:
    Type: AWS::S3::BucketPolicy
    Properties:
      Bucket: !Ref Bucket
      PolicyDocument: { Statement: [] }
`;
  const { plan } = readInput(template, { name: 'template.yaml' });
  const policy = plan.planned_values.root_module.resources.find((r) => r.address === 'aws_s3_bucket_policy.Policy');
  assert.doesNotMatch(JSON.stringify(policy.values), /"(?:known|refs|open|inferred|text)"/);
});

test('1 行の JSON のテンプレートでも、リソースのコード片はそのリソースだけを持つ', () => {
  const template = { AWSTemplateFormatVersion: '2010-09-09', Resources: { Jobs: { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'jobs' } }, Orders: { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'orders' } } } };
  const facts = templateFacts(JSON.stringify(template), 'template.json');
  const orders = facts.sources['aws_sqs_queue.Orders'];
  assert.match(orders.code, /^"Orders"/);
  assert.doesNotMatch(orders.code, /Jobs|AWSTemplateFormatVersion/);
  assert.equal(orders.line, 1);
});
