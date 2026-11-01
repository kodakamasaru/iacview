// PR #1 のレビューの指摘の回帰テスト。入力は model/fixtures/review/fix-cfn/ の手書きのテンプレート。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { readStack } from '../load.mjs';
import { isTemplate, parseTemplate } from './template.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../fixtures/review/fix-cfn/${name}`, import.meta.url));

function factsOf(path) {
  const { plan, sources, ...rest } = readStack(path);
  return extractFacts(plan, sources, rest);
}

function factsOfText(text) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-review-'));
  try {
    const path = join(dir, 'template.yaml');
    writeFileSync(path, text);
    return factsOf(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const exposure = (facts, id) => facts.resources.find((r) => r.id === id).exposure;
const grants = (facts, evidence) => facts.relations.filter((r) => r.type === 'grant' && r.evidence[0].address === evidence).map((r) => `${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();

test('手書き p1: 未確定の Principal は unknown、Principal: {AWS: [*]} は公開', () => {
  const facts = factsOf(fixture('p1.yml'));
  assert.equal(exposure(facts, 'aws_s3_bucket.B1'), 'unknown');
  assert.equal(exposure(facts, 'aws_s3_bucket.B2'), 'public');
  assert.equal(exposure(facts, 'aws_s3_bucket.B3'), 'public');
  assert.equal(exposure(facts, 'aws_s3_bucket.B4'), 'public');
});

test('手書き p1: 未確定の Resource と Action、Not の書き方は、権限を消さず範囲 unknown にする', () => {
  const facts = factsOf(fixture('p1.yml'));
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R1_0'), ['any:* unknown/all']);
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R1_1'), ['any:* unknown/all']);
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R1_2'), ['any:* all/unknown']);
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R1_3'), ['any:* all/unknown']);
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R1_4'), ['any:* unknown/all']);
  assert.ok(!JSON.stringify(facts.relations).includes('"?"'));
});

test('手書き paths: 決まらない If、文の丸ごとの未確定、読める部分の併存', () => {
  const facts = factsOf(fixture('paths.yml'));
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R_0'), ['any:* unknown/listed', 'aws_dynamodb_table.T listed/listed']);
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R_1'), ['aws_dynamodb_table.T listed/unknown']);
  for (const i of [2, 3, 4]) assert.deepEqual(grants(facts, `aws_iam_role_policy.R_${i}`), ['any:* unknown/unknown']);
  assert.deepEqual(grants(facts, 'aws_iam_role_policy.R_6'), ['any:* unknown/listed', 'aws_s3_bucket.B pattern/listed', 'aws_s3_bucket.B2 listed/listed']);
  // Principal が参照かもしれない If、NotPrincipal、文書全体のパラメータ、読めない Condition
  for (const id of ['B', 'B3', 'B4', 'B5']) assert.equal(exposure(facts, `aws_s3_bucket.${id}`), 'unknown');
  // 自分のアカウントの root は、アカウント番号が未確定でも誰でもにはならない
  assert.equal(exposure(facts, 'aws_s3_bucket.B2'), undefined);
  assert.equal(exposure(facts, 'aws_lambda_function.Fn'), 'unknown');
});

test('手書き ne: NoEcho から派生した値（Ref、Sub、Select、Join、Split）と機密の属性は、どこにも平文で出ない', () => {
  const text = JSON.stringify(factsOf(fixture('ne.yml')));
  for (const secret of ['NoEchoDefaultSecret1', 'ListSecretAAA1', 'ListSecretBBB2', 'SplitSecretCCC3', 'SplitSecretDDD4', 'SsmPlainSecret5', 'ApiKeySecretValue66', 'dSecret7']) assert.ok(!text.includes(secret), secret);
});

test('手書き nest: 親が子の NoEcho パラメータに渡したリテラルは伏せる', () => {
  assert.ok(!JSON.stringify(factsOf(fixture('nest/parent.yml'))).includes('PassedLiteralSecret9'));
});

test('手書き: NoEcho は文字列の "true" でも効く', () => {
  const facts = factsOfText(`
Parameters:
  Pw: {Type: String, NoEcho: "true", Default: StringEchoSecret1}
Resources:
  F: {Type: AWS::Lambda::Function, Properties: {Role: arn:aws:iam::1:role/r, Runtime: nodejs20.x, Handler: a.b, Code: {S3Bucket: x, S3Key: y}, Environment: {Variables: {A: !Ref Pw, B: !Base64 {Fn::Join: ["", ["x", !Ref Pw]]}}}}}
`);
  assert.ok(!JSON.stringify(facts).includes('StringEchoSecret1'));
});

test('手書き: 書き方によらず、機密の値はソース片に残らない', () => {
  const secret = String.raw`Quo"te\back's`;
  const yaml = (written) => `
Resources:
  Db:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
      DBInstanceClass: db.t3.micro
      MasterUserPassword: ${written}
`;
  const double = yaml(`"${secret.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`);
  const single = yaml(`'${secret.replaceAll("'", "''")}'`);
  const block = yaml('|\n        first-line-of-secret\n        second-line-of-secret');
  for (const template of [double, single, block]) {
    const { code } = factsOfText(template).sources['aws_db_instance.Db'];
    assert.ok(!/Quo|back|line-of-secret/.test(code), code);
    assert.match(code, /DBInstanceClass/);
  }
});

test('手書き imp: 全部が未確定の Export 名は、どの ImportValue にも合わない', () => {
  const facts = factsOf(fixture('imp'));
  assert.deepEqual(facts.relations.filter((r) => r.type === 'in-subnet'), []);
});

function importFacts(name) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-import-'));
  try {
    writeFileSync(join(dir, 'a.yml'), `
Parameters: {Env: {Type: String}}
Resources:
  Vpc: {Type: AWS::EC2::VPC, Properties: {CidrBlock: 10.0.0.0/16}}
  Sn: {Type: AWS::EC2::Subnet, Properties: {VpcId: !Ref Vpc, CidrBlock: 10.0.0.0/24}}
Outputs:
  X: {Value: !Ref Sn, Export: {Name: ${name}}}
`);
    writeFileSync(join(dir, 'b.yml'), `
Resources:
  I: {Type: AWS::EC2::Instance, Properties: {ImageId: ami-1, SubnetId: !ImportValue dev-subnet}}
`);
    return factsOf(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('手書き: 完全に一致する Export は確定、部分一致は inferred', () => {
  const relation = (facts) => facts.relations.find((r) => r.type === 'in-subnet' && r.from === 'module.b.aws_instance.I');
  assert.notEqual(relation(importFacts('dev-subnet')).basis, 'inferred');
  assert.equal(relation(importFacts('!Sub "${Env}-subnet"')).to, 'module.a.aws_subnet.Sn');
  assert.equal(relation(importFacts('!Sub "${Env}-subnet"')).basis, 'inferred');
  assert.equal(relation(importFacts('!Sub "${Env}-other"')), undefined);
});

test('手書き fe: 読めない Fn::ForEach は未読に残し、入れ子は展開する', () => {
  const facts = factsOf(fixture('fe.yml'));
  assert.deepEqual(facts.meta.unreadModules, ['fe: Fn::ForEach::Buckets']);
  assert.deepEqual(facts.resources.filter((r) => r.type === 'aws_s3_bucket').map((r) => r.id).sort(), ['aws_s3_bucket.Ta1', 'aws_s3_bucket.Ta2', 'aws_s3_bucket.Tb1', 'aws_s3_bucket.Tb2']);
});

test('手書き: Fn::ForEach だけのテンプレートも、テンプレートとして読む', () => {
  const { template, unread } = parseTemplate('Transform: AWS::LanguageExtensions\nResources:\n  Fn::ForEach::A:\n    - N\n    - !Ref Missing\n    - B${N}: {Type: AWS::S3::Bucket}\n');
  assert.ok(isTemplate(template));
  assert.deepEqual(unread, ['Fn::ForEach::A']);
});

test('手書き: ユーザーとグループのポリシーは Terraform と同じ種類になり、権限として読む', () => {
  const facts = factsOfText(`
Resources:
  U:
    Type: AWS::IAM::User
    Properties:
      ManagedPolicyArns: [arn:aws:iam::aws:policy/AdministratorAccess]
      Policies: [{PolicyName: x, PolicyDocument: {Statement: [{Effect: Allow, Action: 's3:*', Resource: '*'}]}}]
  G:
    Type: AWS::IAM::Group
    Properties:
      ManagedPolicyArns: [arn:aws:iam::aws:policy/AdministratorAccess]
`);
  assert.deepEqual(facts.meta.unsupported, {});
  assert.deepEqual(facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.from} ${r.to}`).sort(), ['aws_iam_group.G preset:AdministratorAccess', 'aws_iam_user.U any:*', 'aws_iam_user.U preset:AdministratorAccess']);
});

test('手書き: 属性名の違う機密も伏せる（種類の表と語尾）', () => {
  const facts = factsOfText(`
Resources:
  V: {Type: AWS::EC2::VPNConnection, Properties: {Type: ipsec.1, CustomerGatewayId: a, VpnTunnelOptionsSpecifications: [{PreSharedKey: TunnelKeySecret1}]}}
  H: {Type: AWS::CodePipeline::Webhook, Properties: {Authentication: GITHUB_HMAC, AuthenticationConfiguration: {SecretToken: HookTokenSecret2}, Filters: [], TargetAction: a, TargetPipeline: b, TargetPipelineVersion: 1}}
  S: {Type: AWS::CodeBuild::SourceCredential, Properties: {AuthType: PERSONAL_ACCESS_TOKEN, ServerType: GITHUB, Token: SourceTokenSecret3}}
`);
  const text = JSON.stringify(facts);
  for (const secret of ['TunnelKeySecret1', 'HookTokenSecret2', 'SourceTokenSecret3']) assert.ok(!text.includes(secret), secret);
});

// AWS プロバイダのスキーマ（terraform providers schema -json の出力）があるときだけ動く。無ければ skip で、未検証
const SCHEMA = process.env.INFRALENS_AWS_SCHEMA;
test('表: sensitive-attributes.json は AWS プロバイダのスキーマの sensitive と一致する', { skip: !(SCHEMA && existsSync(SCHEMA)) && 'INFRALENS_AWS_SCHEMA がありません' }, () => {
  const provider = Object.values(JSON.parse(readFileSync(SCHEMA, 'utf8')).provider_schemas)[0];
  const sensitive = (block) => [...Object.entries(block.attributes ?? {}).filter(([, a]) => a.sensitive).map(([name]) => name), ...Object.values(block.block_types ?? {}).flatMap((nested) => sensitive(nested.block))];
  const expected = Object.fromEntries(Object.entries(provider.resource_schemas).map(([type, schema]) => [type, [...new Set(sensitive(schema.block))].sort()]).filter(([, attrs]) => attrs.length));
  assert.deepEqual(JSON.parse(readFileSync(new URL('./sensitive-attributes.json', import.meta.url), 'utf8')), expected);
});
