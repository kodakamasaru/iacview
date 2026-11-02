// PR #1 の 5 回目のレビューの指摘の回帰テスト: SAM の Domain と、黙って読み飛ばしていた属性。
// sam-domain.yaml は手書きで、sam-domain.expanded.json は同じテンプレートの aws-sam-translator の実際の展開結果。ほかの入力はテストの中の手書き
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { readStack } from '../load.mjs';
import { expandSam } from './sam.mjs';
import { parseTemplate } from './template.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../fixtures/review/fix5-rest/${name}`, import.meta.url));

function factsOfPath(path) {
  const { plan, sources, ...scanned } = readStack(path);
  return extractFacts(plan, sources, scanned);
}

function factsOf(body) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-sam-'));
  try {
    const path = join(dir, 'template.yaml');
    writeFileSync(path, `Transform: AWS::Serverless-2016-10-31\n${body}`);
    return factsOfPath(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const expanded = (body) => expandSam(parseTemplate(`Transform: AWS::Serverless-2016-10-31\n${body}`).template).template.Resources;
const exposures = (facts) => Object.fromEntries(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure]));
const resourceKeys = (facts) => facts.resources.map((r) => `${r.id} ${r.exposure ?? ''}`).sort();
const relationKeys = (facts) => facts.relations.map((r) => `${r.type} ${r.from} ${r.to}`).sort();

test('実際の展開結果と同じ: Domain のドメイン、対応づけ、公開、線', () => {
  const [written, translated] = ['sam-domain.yaml', 'sam-domain.expanded.json'].map((name) => factsOfPath(fixture(name)));
  assert.deepEqual(resourceKeys(written), resourceKeys(translated));
  assert.deepEqual(relationKeys(written), relationKeys(translated));
  assert.deepEqual(exposures(written), { 'aws_api_gateway_rest_api.Closed': 'private', 'aws_api_gateway_rest_api.Plain': 'private', 'aws_api_gateway_rest_api.Rest': 'public', 'aws_apigatewayv2_api.Http': 'public' });
});

const DISABLED_API = `
    Properties:
      StageName: prod
      DisableExecuteApiEndpoint: true`;

test('手書き: Globals の Domain は、暗黙の API にも効く', () => {
  const facts = factsOf(`
Globals:
  Api:
    DisableExecuteApiEndpoint: true
    Domain: { DomainName: a.example.com, CertificateArn: arn:aws:acm:us-east-1:111111111111:certificate/x }
Resources:
  Fn:
    Type: AWS::Serverless::Function
    Properties:
      Handler: i.h
      Runtime: nodejs20.x
      InlineCode: x
      Events:
        A: { Type: Api, Properties: { Path: /a, Method: get } }
`);
  assert.equal(exposures(facts)['aws_api_gateway_rest_api.ServerlessRestApi'], 'public');
});

test('手書き: 読めないエンドポイントのドメインは、公開と決めず private とも決めない', () => {
  const facts = factsOf(`
Parameters:
  P: { Type: String }
Resources:
  Api:
    Type: AWS::Serverless::Api${DISABLED_API}
      Domain: { DomainName: a.example.com, CertificateArn: x, EndpointConfiguration: !Ref P }
`);
  assert.equal(exposures(facts)['aws_api_gateway_rest_api.Api'], 'unknown');
});

test('手書き: Domain 全体が組み込み関数なら未読に残し、private と決めない', () => {
  const facts = factsOf(`
Parameters:
  P: { Type: String }
Resources:
  Api:
    Type: AWS::Serverless::Api${DISABLED_API}
      Domain: !Ref P
`);
  assert.equal(exposures(facts)['aws_api_gateway_rest_api.Api'], 'unknown');
  assert.ok(facts.meta.unreadModules.some((m) => m.includes('Api.Domain')));
});

test('手書き: リソースポリシーと S3 の定義は未読に残す', () => {
  const facts = factsOf(`
Resources:
  Api:
    Type: AWS::Serverless::Api
    Properties:
      StageName: prod
      DefinitionUri: s3://bucket/api.yaml
      Policy: { Version: '2012-10-17', Statement: [] }
      Auth:
        ResourcePolicy: { IpRangeAllowlist: [10.0.0.0/8] }
  Http:
    Type: AWS::Serverless::HttpApi
    Properties:
      DefinitionUri: s3://bucket/http.yaml
  Fn:
    Type: AWS::Serverless::Function
    Properties:
      Handler: i.h
      Runtime: nodejs20.x
      InlineCode: x
      Events:
        A:
          Type: Api
          Properties: { RestApiId: !Ref Api, Path: /a, Method: get, Auth: { ResourcePolicy: { IpRangeAllowlist: [10.0.0.0/8] } } }
`);
  const unread = facts.meta.unreadModules.join(' ');
  for (const name of ['Api.DefinitionUri', 'Http.DefinitionUri', 'Api.Policy', 'Api.Auth.ResourcePolicy', 'Fn.A.Auth.ResourcePolicy']) assert.ok(unread.includes(name), name);
});

test('手書き: 関数と状態マシンの信頼ポリシーと権限の境界を、暗黙のロールに渡す', () => {
  const resources = expanded(`
Resources:
  Fn:
    Type: AWS::Serverless::Function
    Properties:
      Handler: i.h
      Runtime: nodejs20.x
      InlineCode: x
      RolePath: /app/
      PermissionsBoundary: arn:aws:iam::111111111111:policy/b
      AssumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: Allow, Action: sts:AssumeRole, Principal: { AWS: arn:aws:iam::222222222222:root } }] }
  Sm:
    Type: AWS::Serverless::StateMachine
    Properties:
      PermissionsBoundary: arn:aws:iam::111111111111:policy/b
      Definition: {}
`);
  assert.equal(resources.FnRole.Properties.AssumeRolePolicyDocument.Statement[0].Principal.AWS, 'arn:aws:iam::222222222222:root');
  assert.equal(resources.FnRole.Properties.PermissionsBoundary, 'arn:aws:iam::111111111111:policy/b');
  assert.equal(resources.FnRole.Properties.Path, '/app/');
  assert.equal(resources.SmRole.Properties.PermissionsBoundary, 'arn:aws:iam::111111111111:policy/b');
});

test('手書き: HTTP API のルートの認証は、イベント、API の既定の順に読む', () => {
  const resources = expanded(`
Resources:
  Http:
    Type: AWS::Serverless::HttpApi
    Properties:
      Auth:
        DefaultAuthorizer: Jwt
        Authorizers:
          Jwt: { JwtConfiguration: { issuer: x }, IdentitySource: $request.header.Authorization }
          Fn: { FunctionArn: arn }
  Fn:
    Type: AWS::Serverless::Function
    Properties:
      Handler: i.h
      Runtime: nodejs20.x
      InlineCode: x
      Events:
        A: { Type: HttpApi, Properties: { ApiId: !Ref Http, Path: /a, Method: get } }
        B: { Type: HttpApi, Properties: { ApiId: !Ref Http, Path: /b, Method: get, Auth: { Authorizer: NONE } } }
        C: { Type: HttpApi, Properties: { ApiId: !Ref Http, Path: /c, Method: get, Auth: { Authorizer: Fn } } }
`);
  assert.equal(resources.FnARoute.Properties.AuthorizationType, 'JWT');
  assert.equal(resources.FnBRoute.Properties.AuthorizationType, 'NONE');
  assert.equal(resources.FnCRoute.Properties.AuthorizationType, 'CUSTOM');
});

test('手書き: EndpointConfiguration の VPC エンドポイントを残す', () => {
  const resources = expanded(`
Resources:
  Api:
    Type: AWS::Serverless::Api
    Properties:
      StageName: prod
      EndpointConfiguration: { Type: PRIVATE, VPCEndpointIds: [vpce-1] }
`);
  assert.deepEqual(resources.Api.Properties.EndpointConfiguration, { Types: ['PRIVATE'], VpcEndpointIds: ['vpce-1'] });
});
