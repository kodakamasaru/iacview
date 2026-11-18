// CloudFormation の入口。同じ構成なら Terraform と同じ事実になること。
// model/fixtures/cloudformation/ の出どころ:
//   services/plan.json       実際の terraform plan（ダミーの認証情報）
//   sam*.expanded.json       aws-sam-translator の変換の出力
//   cdk.out、cdk-multi.out   実際の cdk synth の出力
//   serverless/              実際の serverless package の出力
//   それ以外の *.yaml        手書き
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { evaluate } from '../../../evaluate/evaluate.mjs';
import { scanStack } from '../../terraform/source.mjs';
import { CATALOG } from '../../aws/catalog.mjs';
import { FRONTENDS, readStack } from '../load.mjs';
import { isResource, knownTypes, terraformType, UNREAD_PREFIX } from './types.mjs';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const fixture = (name) => `${FIXTURES}cloudformation/${name}`;

function factsOf(path) {
  const { plan, sources, ...rest } = readStack(path);
  return extractFacts(plan, sources, rest);
}

function terraformFacts(dir) {
  const { sources, ...rest } = scanStack(dir);
  return extractFacts(JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8')), sources, rest);
}

/** model/style.test.mjs と同じ比較 */
function resultOf(facts) {
  const nameOf = (id) => facts.resources.find((r) => r.id === id).displayName;
  return {
    findings: evaluate(facts).map((x) => `${x.severity} ${x.rule} ${nameOf(x.target)} ${x.message}`).sort(),
    exposure: facts.resources.filter((r) => r.exposure).map((r) => `${r.displayName} ${r.exposure}`).sort(),
  };
}

/** 関係を、アドレスによらない形にする */
function relationsOf(facts) {
  const nameOf = (id) => {
    const r = facts.resources.find((x) => x.id === id);
    return r ? `${r.type}:${r.displayName}` : id;
  };
  return facts.relations.map((r) => [r.type, nameOf(r.from), nameOf(r.to), r.type === 'flow' ? r.detail?.label : '', JSON.stringify(r.detail?.ports ?? r.detail?.scope ?? '')].join(' ')).sort();
}

function withTemplate(text, run) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-cfn-'));
  try {
    const path = join(dir, 'template.yaml');
    writeFileSync(path, text);
    return run(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const styleBase = resultOf(terraformFacts(`${FIXTURES}style/base`));

for (const name of ['base.yaml', 'sam.yaml', 'sam.expanded.json', 'cdk.out']) {
  test(`${name}: Terraform と同じ指摘と公開の状態になる`, () => {
    assert.deepEqual(resultOf(factsOf(fixture(name))), styleBase);
  });
}

test('基準の構成: 事実は Terraform と同じ。公開ポリシーは文書の参照で読めるので resolved になる', () => {
  // 送信を書かない SG は、Terraform では閉じ、CloudFormation では既定の全許可が残る
  const norm = (facts) => relationsOf(facts).filter((r) => !/^route|^in-network aws_internet_gateway|^firewall-egress|^egress-blocked/.test(r));
  assert.deepEqual(norm(factsOf(fixture('base.yaml'))), norm(terraformFacts(`${FIXTURES}style/base`)));
  const access = factsOf(fixture('base.yaml')).relations.find((r) => r.type === 'internet-access' && r.detail?.via === 'policy');
  assert.equal(access.basis, 'resolved');
});

test('多くのサービスの構成: 関係が Terraform と一致する', () => {
  const dir = fixture('services');
  const fromTemplate = factsOf(`${dir}/template.yaml`);
  const fromPlan = terraformFacts(dir);
  assert.deepEqual(relationsOf(fromTemplate), relationsOf(fromPlan));
  const lb = (facts) => facts.resources.find((r) => r.type === 'aws_lb').exposure;
  assert.equal(lb(fromPlan), 'public');
  assert.equal(lb(fromTemplate), 'public');
  assert.deepEqual(resultOf(fromTemplate).findings, resultOf(fromPlan).findings);
  assert.deepEqual(fromTemplate.meta.unsupported, {});
  assert.equal(fromTemplate.meta.region, 'ap-northeast-1');
});

test('SAM の展開: aws-sam-translator の出力と同じ事実になる', () => {
  for (const name of ['sam', 'sam-events']) {
    const mine = factsOf(fixture(`${name}.yaml`));
    const translated = factsOf(fixture(`${name}.expanded.json`));
    assert.deepEqual(relationsOf(mine), relationsOf(translated), name);
    assert.deepEqual(resultOf(mine), resultOf(translated), name);
  }
});

test('SAM: ポリシーのテンプレート、イベント、Globals を読む', () => {
  const facts = factsOf(fixture('sam-events.yaml'));
  const relations = relationsOf(facts);
  const has = (text) => assert.ok(relations.some((r) => r.includes(text)), text);
  has('grant aws_iam_role:ApiHandlerRole aws_dynamodb_table:orders');
  has('flow aws_sqs_queue:jobs aws_lambda_function:event-worker');
  has('flow aws_s3_bucket:uploads-bucket aws_lambda_function:event-worker');
  has('flow aws_sns_topic:alerts aws_lambda_function:event-worker');
  has('flow aws_sfn_state_machine:order-flow aws_lambda_function:event-worker');
  assert.equal(facts.resources.find((r) => r.displayName === 'public-url').exposure, 'public');
  assert.ok(facts.resources.find((r) => r.displayName === 'api-handler').settings.some((s) => s.label === '環境変数' && s.value.includes('STAGE = prod')));
});

test('CDK: synth の出力を読み、スタック名をモジュールにする', () => {
  const facts = factsOf(fixture('cdk.out'));
  assert.equal(facts.meta.region, 'ap-northeast-1');
  assert.equal(facts.meta.toolVersion.startsWith('cdk '), true);
  assert.deepEqual(facts.meta.unsupported, {});
  const multi = factsOf(fixture('cdk-multi.out'));
  const relations = relationsOf(multi);
  const fn = multi.resources.find((r) => r.type === 'aws_lambda_function');
  assert.ok(fn.id.startsWith('module.Service.'));
  const types = (type) => multi.relations.filter((r) => r.type === type && r.from === fn.id).map((r) => r.to);
  // Export、ネストの出力、ImportValue をたどって、別のスタックのリソースに届く
  assert.equal(types('in-subnet').length, 2);
  assert.ok(types('in-subnet').every((id) => id.startsWith('module.Network.aws_subnet.')));
  assert.ok(relations.some((r) => /^flow aws_sqs_queue:\S+ aws_lambda_function/.test(r)));
  const role = multi.relations.find((r) => r.type === 'runs-as' && r.from === fn.id).to;
  assert.ok(multi.relations.some((r) => r.type === 'grant' && r.from === role && r.to.startsWith('module.Data-Storage') && r.to.includes('aws_s3_bucket')));
});

test('ネストしたスタック: パラメータと出力をたどり、読めないテンプレートは未読に残す', () => {
  const facts = factsOf(fixture('nested/parent.yaml'));
  const host = facts.resources.find((r) => r.displayName === 'nested-host');
  assert.equal(host.exposure, 'public');
  assert.ok(facts.relations.some((r) => r.type === 'in-subnet' && r.from === host.id && r.to === 'module.parent-Network.aws_subnet.Subnet'));
  assert.equal(facts.resources.find((r) => r.type === 'aws_vpc').values.cidr, '10.2.0.0/16');
  assert.deepEqual(facts.meta.unreadModules, ['parent/Remote']);
});

test('ディレクトリ: Export と ImportValue でスタックをまたぐ', () => {
  const facts = factsOf(fixture('imports'));
  const fn = facts.resources.find((r) => r.displayName === 'import-fn');
  assert.ok(facts.relations.some((r) => r.type === 'in-subnet' && r.from === fn.id && r.to === 'module.network.aws_subnet.Subnet'));
});

test('Serverless Framework: 生成されたテンプレートをそのまま読む', () => {
  const facts = factsOf(fixture('serverless'));
  assert.equal(facts.meta.region, 'ap-northeast-1');
  assert.deepEqual(facts.meta.unsupported, {});
  const fn = facts.resources.filter((r) => r.type === 'aws_lambda_function');
  // AWS::Lambda::Version は関数の版で、別のノードにしない
  assert.equal(fn.length, 1);
  const relations = relationsOf(facts);
  assert.ok(relations.some((r) => r.startsWith('flow aws_sqs_queue:sls-jobs aws_lambda_function:slsdemo-dev-api')));
  assert.ok(relations.some((r) => r.startsWith('flow aws_apigatewayv2_api:dev-slsdemo aws_lambda_function:slsdemo-dev-api')));
  assert.ok(relations.some((r) => /^grant aws_iam_role:\S+ aws_dynamodb_table:sls-orders/.test(r)));
});

test('Fn::ForEach と読めない Transform', () => {
  const text = `Transform: [AWS::LanguageExtensions, Example::Macro]
Parameters:
  Names:
    Type: CommaDelimitedList
    Default: a,b
Resources:
  Fn::ForEach::Queues:
    - Name
    - !Ref Names
    - Queue\${Name}:
        Type: AWS::SQS::Queue
        Properties:
          QueueName: !Sub 'q-\${Name}'
          Tags:
            - Key: Name
              Value: !Ref Name
`;
  withTemplate(text, (path) => {
    const facts = factsOf(path);
    assert.deepEqual(facts.resources.filter((r) => r.type === 'aws_sqs_queue').map((r) => r.displayName), ['q-a', 'q-b']);
    assert.deepEqual(facts.meta.unreadModules, ['template: Transform Example::Macro']);
  });
});

test('ファイルの判別: テンプレートと plan を取り違えない', () => {
  const frontendOf = (path) => {
    const text = readFileSync(path, 'utf8');
    let doc = null;
    try {
      doc = JSON.parse(text);
    } catch {}
    return FRONTENDS.find((f) => f.detect({ path, text, doc }))?.id;
  };
  assert.equal(frontendOf(`${FIXTURES}style/base/plan.json`), 'terraform');
  assert.equal(frontendOf(fixture('base.yaml')), 'cloudformation');
  assert.equal(frontendOf(fixture('sam.yaml')), 'cloudformation');
  assert.equal(frontendOf(fixture('sam.expanded.json')), 'cloudformation');
  assert.equal(frontendOf(fixture('cdk.out/manifest.json')), 'cloudformation');
  withTemplate('apiVersion: v1\nkind: Pod\nmetadata:\n  name: x\n', (path) => assert.throws(() => readStack(path), /対応していない入力/));
  withTemplate('service: api\nprovider:\n  name: aws\nresources:\n  Resources: {}\n', (path) => assert.throws(() => readStack(path), /対応していない入力/));
});

test('種類の表: CATALOG の種類はすべて対応する', () => {
  const fsx = ['ONTAP', 'OPENZFS', 'WINDOWS'].map((FileSystemType) => terraformType('AWS::FSx::FileSystem', { FileSystemType }));
  const mapped = new Set([...knownTypes().map((t) => terraformType(t, {})), ...fsx]);
  // 公式の CloudFormation の定義に対応する種類が無いもの。Lex と SES は新しい種類（lexv2models、sesv2）に読む
  const noResource = ['aws_elastictranscoder_pipeline', 'aws_finspace_kx_cluster', 'aws_finspace_kx_database', 'aws_bedrock_custom_model', 'aws_lex_bot', 'aws_athena_database', 'aws_cloudsearch_domain', 'aws_glacier_vault', 'aws_ses_domain_identity', 'aws_workmail_organization', 'aws_devicefarm_project', 'aws_inspector2_enabler'];
  assert.deepEqual(Object.keys(CATALOG).filter((type) => !mapped.has(type)).toSorted(), noResource.toSorted());
  assert.equal(terraformType('AWS::RDS::DBInstance', { DBClusterIdentifier: 'x' }), 'aws_rds_cluster_instance');
  assert.equal(terraformType('AWS::FSx::FileSystem', { FileSystemType: 'ONTAP' }), 'aws_fsx_ontap_file_system');
  assert.equal(isResource('AWS::CDK::Metadata'), false);
});

const RESOURCE_HEADER = "AWSTemplateFormatVersion: '2010-09-09'\n";

test('表に無い種類は未読の件数に残す', () => {
  const text = `${RESOURCE_HEADER}Resources:\n  Odd:\n    Type: AWS::Made::Up\n  Custom:\n    Type: Custom::Thing\n    Properties:\n      ServiceToken: x\n  Meta:\n    Type: AWS::CDK::Metadata\n`;
  withTemplate(text, (path) => {
    const { meta, configs } = factsOf(path);
    assert.deepEqual(meta.unsupported, { [`${UNREAD_PREFIX}aws_made_up`]: 1, [`${UNREAD_PREFIX}custom_thing`]: 1 });
    assert.ok(Object.keys(configs).some((address) => address.includes('Odd')));
  });
});

test('式: 値が確定しなければ未確定、読めなければ unknown', () => {
  const text = `${RESOURCE_HEADER}Parameters:
  Size:
    Type: String
  Stage:
    Type: String
    Default: prod
Conditions:
  Prod: !Equals [!Ref Stage, prod]
  Open: !Equals [!Ref Size, big]
Resources:
  Sized:
    Type: AWS::SQS::Queue
    Properties:
      QueueName: !Sub 'q-\${Stage}'
      VisibilityTimeout: !If [Prod, 10, 20]
      DelaySeconds: !If [Open, 1, !Ref AWS::NoValue]
      KmsMasterKeyId: !If [Prod, !Ref AWS::NoValue, x]
  Db:
    Type: AWS::RDS::DBInstance
    Properties:
      DBInstanceIdentifier: !Join ['-', [db, !Ref Stage]]
      PubliclyAccessible: !If [Open, true, false]
      MasterUserPassword: secret-value
`;
  withTemplate(text, (path) => {
    const { plan } = readStack(path);
    const of = (type) => plan.planned_values.root_module.resources.find((r) => r.type === type);
    const queue = of('aws_sqs_queue');
    assert.equal(queue.values.name, 'q-prod');
    assert.equal(queue.values.visibility_timeout_seconds, 10);
    assert.equal('kms_master_key_id' in queue.values, false);
    assert.equal(plan.resource_changes.find((c) => c.type === 'aws_sqs_queue').change.after_unknown.delay_seconds, true);
    const db = of('aws_db_instance');
    assert.equal(db.values.identifier, 'db-prod');
    assert.deepEqual(db.sensitive_values, { password: true });
    assert.equal(JSON.stringify(factsOf(path)).includes('secret-value'), false);
  });
});

test('ポリシー: Deny と条件を読み、参照と文字列の Resource を分ける', () => {
  const text = `${RESOURCE_HEADER}Resources:
  Bucket:
    Type: AWS::S3::Bucket
  Named:
    Type: AWS::S3::Bucket
    Properties:
      BucketName: named-bucket
  Queue:
    Type: AWS::SQS::Queue
  Topic:
    Type: AWS::SNS::Topic
  Policy:
    Type: AWS::SQS::QueuePolicy
    Properties:
      Queues:
        - !Ref Queue
      PolicyDocument:
        Statement:
          - Effect: Allow
            Principal: '*'
            Action: sqs:SendMessage
            Resource: !GetAtt Queue.Arn
            Condition:
              ArnEquals:
                aws:SourceArn: !Ref Topic
  Role:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument:
        Statement:
          - Effect: Allow
            Principal:
              Service: lambda.amazonaws.com
            Action: sts:AssumeRole
      Policies:
        - PolicyName: mixed
          PolicyDocument:
            Statement:
              - Effect: Allow
                Action: s3:GetObject
                Resource:
                  - !Sub '\${Bucket.Arn}/*'
                  - !Sub 'arn:\${AWS::Partition}:s3:::named-bucket/*'
              - Effect: Deny
                Action: s3:DeleteObject
                Resource: !GetAtt Bucket.Arn
  Fn:
    Type: AWS::Lambda::Function
    Properties:
      Role: !GetAtt Role.Arn
      Code:
        ZipFile: x
`;
  withTemplate(text, (path) => {
    const facts = factsOf(path);
    const grants = facts.relations.filter((r) => r.type === 'grant').map((r) => [r.to, r.detail.actions]);
    assert.deepEqual(grants.toSorted(), [['aws_s3_bucket.Bucket', ['s3:GetObject']], ['aws_s3_bucket.Named', ['s3:GetObject']]]);
    assert.equal(facts.resources.find((r) => r.id === 'aws_sqs_queue.Queue').exposure, undefined);
    assert.ok(facts.relations.some((r) => r.type === 'resource-policy' && r.from === 'aws_sns_topic.Topic' && r.to === 'aws_sqs_queue.Queue'));
  });
});

test('属性の形: 種類の表が読む属性にそろえる', () => {
  const text = `${RESOURCE_HEADER}Resources:
  Fn:
    Type: AWS::Lambda::Function
    Properties:
      FunctionName: rule-fn
      Code:
        ZipFile: x
  Rule:
    Type: AWS::IoT::TopicRule
    Properties:
      RuleName: alarms
      TopicRulePayload:
        Sql: SELECT * FROM 'a'
        RuleDisabled: false
        Actions:
          - Lambda:
              FunctionArn: !GetAtt Fn.Arn
  Api:
    Type: AWS::AppSync::GraphQLApi
    Properties:
      Name: graph
      AuthenticationType: API_KEY
  Source:
    Type: AWS::AppSync::DataSource
    Properties:
      ApiId: !GetAtt Api.ApiId
      Name: fn
      Type: AWS_LAMBDA
      LambdaConfig:
        LambdaFunctionArn: !GetAtt Fn.Arn
`;
  withTemplate(text, (path) => {
    const { plan } = readStack(path);
    const config = (type) => plan.configuration.root_module.resources.find((r) => r.type === type).expressions;
    assert.deepEqual(config('aws_iot_topic_rule').lambda[0].function_arn.references, ['aws_lambda_function.Fn.arn']);
    assert.deepEqual(config('aws_appsync_datasource').lambda_config[0].function_arn.references, ['aws_lambda_function.Fn.arn']);
    assert.equal(plan.planned_values.root_module.resources.find((r) => r.type === 'aws_iot_topic_rule').values.enabled, true);
  });
});

test('CLI: テンプレートから model.json を作る', () => {
  const cli = fileURLToPath(new URL('../../../cli.mjs', import.meta.url));
  const model = JSON.parse(execFileSync('node', [cli, 'model', fixture('base.yaml')], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  assert.equal(model.meta.generatedFrom, 'cloudformation');
  assert.ok(model.nodes.some((n) => n.name === 'style-data'));
  assert.equal(model.findings.length, 5);
});

test('SecurityGroupEgress を書かない SG には既定の全許可が残るので、別のルールを足しても届く', () => {
  const template = (egress) => `
Resources:
  Vpc:
    Type: AWS::EC2::VPC
    Properties: { CidrBlock: 10.0.0.0/16 }
  A:
    Type: AWS::EC2::SecurityGroup
    Properties:
      GroupDescription: a
      VpcId: !Ref Vpc${egress}
  B:
    Type: AWS::EC2::SecurityGroup
    Properties:
      GroupDescription: b
      VpcId: !Ref Vpc
      SecurityGroupEgress:
        - { IpProtocol: tcp, FromPort: 443, ToPort: 443, CidrIp: 10.0.0.0/8 }
  In:
    Type: AWS::EC2::SecurityGroupIngress
    Properties: { GroupId: !Ref B, IpProtocol: tcp, FromPort: 443, ToPort: 443, SourceSecurityGroupId: !Ref A }
  Out:
    Type: AWS::EC2::SecurityGroupEgress
    Properties: { GroupId: !Ref A, IpProtocol: tcp, FromPort: 80, ToPort: 80, CidrIp: 10.0.0.0/8 }
  X:
    Type: AWS::EC2::Instance
    Properties: { ImageId: ami-1, SecurityGroupIds: [!Ref A] }
  Y:
    Type: AWS::EC2::Instance
    Properties: { ImageId: ami-1, SecurityGroupIds: [!Ref B] }
`;
  const blocked = (text) => withTemplate(text, (path) => factsOf(path).relations.filter((r) => r.type === 'egress-blocked').length);
  assert.equal(blocked(template('')), 0);
  assert.equal(blocked(template('\n      SecurityGroupEgress:\n        - { IpProtocol: tcp, FromPort: 80, ToPort: 80, CidrIp: 10.0.0.0/8 }')), 1);
});

test('参照を含む文でも、NotResource と NotAction と Deny を読む', () => {
  const template = `
Resources:
  Bucket:
    Type: AWS::S3::Bucket
  Role:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument: { Statement: [{ Effect: Allow, Principal: { Service: lambda.amazonaws.com }, Action: sts:AssumeRole }] }
      Policies:
        - PolicyName: p
          PolicyDocument:
            Statement:
              - { Effect: Allow, Action: s3:*, NotResource: !GetAtt Bucket.Arn }
              - { Effect: Allow, NotAction: iam:*, Resource: !GetAtt Bucket.Arn }
              - { Effect: Deny, Action: s3:DeleteObject, Resource: !GetAtt Bucket.Arn }
`;
  const relations = withTemplate(template, (path) => factsOf(path).relations);
  const grants = relations.filter((r) => r.type === 'grant');
  const wide = grants.find((r) => r.to === 'any:*');
  assert.equal(wide.detail.scope.targets, 'all');
  assert.deepEqual(wide.detail.excludedTargets.flatMap((x) => x.targets).length, 1);
  assert.ok(grants.some((r) => r.detail.excludedActions?.includes('iam:*')));
  assert.equal(relations.filter((r) => r.type === 'deny').length, 1);
});

test('数値で書いた IpProtocol: -1 も、すべてのプロトコルとして読む', () => {
  const template = `AWSTemplateFormatVersion: '2010-09-09'
Resources:
  SgA:
    Type: AWS::EC2::SecurityGroup
    Properties:
      GroupDescription: a
      VpcId: vpc-1
      SecurityGroupIngress:
        - IpProtocol: -1
          CidrIp: 0.0.0.0/0
      SecurityGroupEgress:
        - IpProtocol: -1
          CidrIp: 0.0.0.0/0
  SgB:
    Type: AWS::EC2::SecurityGroup
    Properties:
      GroupDescription: b
      VpcId: vpc-1
      SecurityGroupIngress:
        - IpProtocol: tcp
          FromPort: 443
          ToPort: 443
          SourceSecurityGroupId: !Ref SgA
  A:
    Type: AWS::EC2::Instance
    Properties:
      ImageId: ami-1
      SecurityGroupIds: [!Ref SgA]
  B:
    Type: AWS::EC2::Instance
    Properties:
      ImageId: ami-1
      SecurityGroupIds: [!Ref SgB]
`;
  withTemplate(template, (path) => {
    const facts = factsOf(path);
    const rules = facts.relations.filter((r) => r.type === 'firewall-allow' || r.type === 'firewall-egress');
    assert.ok(rules.some((r) => r.detail.ports?.protocol === 'all'));
    assert.ok(!rules.some((r) => String(r.detail.ports?.protocol) === '-1'));
    // 送信は全開放なので、受信の許可された相手に届く
    assert.deepEqual(facts.relations.filter((r) => r.type === 'egress-blocked'), []);
  });
});
