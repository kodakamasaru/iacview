import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { factsOfPath } from '../../../test/support/inputs/input.mjs';
import { templateFacts, templateRead } from '../../../test/support/inputs/cfn-pulumi.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../test/fixtures/review/fix5-rest/${name}`, import.meta.url));
const SAM = 'Transform: AWS::Serverless-2016-10-31\n';
const factsOf = (body) => templateFacts(`${SAM}${body}`);

function expanded(body) {
  const { plan } = templateRead(`${SAM}${body}`);
  return Object.fromEntries(plan.planned_values.root_module.resources.map((r) => [r.address, r.values]));
}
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
  const role = resources['aws_iam_role.FnRole'];
  assert.equal(JSON.parse(role.assume_role_policy).Statement[0].Principal.AWS, 'arn:aws:iam::222222222222:root');
  assert.equal(role.permissions_boundary, 'arn:aws:iam::111111111111:policy/b');
  assert.equal(role.path, '/app/');
  assert.equal(resources['aws_iam_role.SmRole'].permissions_boundary, 'arn:aws:iam::111111111111:policy/b');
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
  assert.equal(resources['aws_apigatewayv2_route.FnARoute'].authorization_type, 'JWT');
  assert.equal(resources['aws_apigatewayv2_route.FnBRoute'].authorization_type, 'NONE');
  assert.equal(resources['aws_apigatewayv2_route.FnCRoute'].authorization_type, 'CUSTOM');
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
  assert.deepEqual(resources['aws_api_gateway_rest_api.Api'].endpoint_configuration, [{ types: ['PRIVATE'], vpc_endpoint_ids: ['vpce-1'] }]);
});

test('手書き: 組み込み関数で書いたドメイン名の論理 ID は、SAM と同じくキーを並べ替え、ASCII 以外をエスケープした JSON から作る', () => {
  const domainIds = (domainName) =>
    Object.keys(
      expanded(`
Resources:
  Api:
    Type: AWS::Serverless::Api
    Properties:
      StageName: prod
      Domain: { DomainName: ${domainName}, CertificateArn: x }
`),
    ).filter((address) => address.startsWith('aws_api_gateway_domain_name.'));
  assert.deepEqual(domainIds(`!Sub ['\${B}\${A}.example.com', { B: b, A: a }]`), ['aws_api_gateway_domain_name.ApiGatewayDomainName29e5f84467']);
  assert.deepEqual(domainIds(`!Join ['', ['ä', '.example.com']]`), ['aws_api_gateway_domain_name.ApiGatewayDomainNamef96550c67a']);
});
