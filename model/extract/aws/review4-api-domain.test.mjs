// PR #1 の 4 回目のレビューの指摘の回帰テスト: API Gateway のカスタムドメインの公開経路。
// Terraform の入力は model/fixtures/review/fix4-secret/api/ の実際の terraform plan。CloudFormation と Pulumi は、このファイルの中の手書きの入力。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { readStack } from '../iac/load.mjs';
import { PLAN_MUTATIONS, planPositions } from '../iac/plan-positions.mjs';
import { checkAll } from '../iac/unread-invariant.mjs';
import { INTERNET_ID } from '../../schema.mjs';

const plan = JSON.parse(readFileSync(fileURLToPath(new URL('../../fixtures/review/fix4-secret/api/plan.json', import.meta.url)), 'utf8'));
const facts = extractFacts(plan);

const exposureOf = (result, id) => result.resources.find((r) => r.id === id)?.exposure;
const inbound = (result) => result.relations.filter((r) => r.type === 'flow' && r.from === INTERNET_ID).map((r) => r.to).sort();
const publicApis = (result) => result.resources.filter((r) => /api_gateway_rest_api|apigatewayv2_api$/.test(r.type) && r.exposure === 'public').map((r) => r.id).sort();

function fromFile(name, text) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-api-'));
  try {
    const path = join(dir, name);
    writeFileSync(path, text);
    const { plan: read, sources, ...scanned } = readStack(path);
    return extractFacts(read, sources, scanned);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('実 plan: 既定のエンドポイントを切っても、カスタムドメインに対応づけた API は公開', () => {
  assert.equal(exposureOf(facts, 'aws_apigatewayv2_api.mapped'), 'public');
  assert.equal(exposureOf(facts, 'aws_api_gateway_rest_api.mapped'), 'public');
  assert.equal(exposureOf(facts, 'aws_api_gateway_rest_api.crossed'), 'public');
});

test('実 plan: 対応づけが無ければ private、PRIVATE のドメインは private、ドメインが読めなければ unknown', () => {
  assert.equal(exposureOf(facts, 'aws_apigatewayv2_api.closed'), 'private');
  assert.equal(exposureOf(facts, 'aws_api_gateway_rest_api.private_domain'), 'private');
  assert.equal(exposureOf(facts, 'aws_api_gateway_rest_api.outside'), 'unknown');
});

test('実 plan: インターネットからの線は、公開の状態と同じ規則で引く', () => {
  assert.deepEqual(inbound(facts), publicApis(facts));
  assert.equal(inbound(facts).length, 3);
});

test('実 plan: ドメインと対応づけの種類は未対応に数えない', () => {
  assert.deepEqual(facts.meta.unsupported, {});
});

for (const kind of Object.keys(PLAN_MUTATIONS)) {
  test(`実 plan の全位置を ${kind} に変えても、落ちず、弱まらない`, () => {
    const { count, problems } = checkAll(facts, planPositions(plan, kind, extractFacts));
    assert.ok(count > 50);
    assert.deepEqual(problems, []);
  });
}

test('手書き: 対応づけの付け先の API が読めなければ、どの API も private と決めない', () => {
  const doc = structuredClone(plan);
  const change = doc.resource_changes.find((c) => c.address === 'aws_api_gateway_base_path_mapping.mapped');
  const expressions = doc.configuration.root_module.resources.find((r) => r.address === change.address).expressions;
  expressions.api_id = { references: [] };
  change.change.after_unknown.api_id = true;
  const result = extractFacts(doc);
  assert.equal(exposureOf(result, 'aws_api_gateway_rest_api.private_domain'), 'unknown');
  assert.equal(exposureOf(result, 'aws_apigatewayv2_api.closed'), 'private');
});

const REGIONAL = { EndpointConfiguration: { Types: ['REGIONAL'] } };

const template = (Resources) => JSON.stringify({ Parameters: { P: { Type: 'String' } }, Resources });

test('手書きの CloudFormation: REST API と HTTP API の対応づけも公開にする', () => {
  const result = fromFile(
    'template.json',
    template({
      Rest: { Type: 'AWS::ApiGateway::RestApi', Properties: { Name: 'r', DisableExecuteApiEndpoint: true } },
      RestDomain: { Type: 'AWS::ApiGateway::DomainName', Properties: { DomainName: 'r.example.com', ...REGIONAL } },
      RestMap: { Type: 'AWS::ApiGateway::BasePathMapping', Properties: { DomainName: { Ref: 'RestDomain' }, RestApiId: { Ref: 'Rest' } } },
      Http: { Type: 'AWS::ApiGatewayV2::Api', Properties: { Name: 'h', ProtocolType: 'HTTP', DisableExecuteApiEndpoint: true } },
      HttpDomain: { Type: 'AWS::ApiGatewayV2::DomainName', Properties: { DomainName: 'h.example.com', DomainNameConfigurations: [{ EndpointType: 'REGIONAL' }] } },
      HttpMap: { Type: 'AWS::ApiGatewayV2::ApiMapping', Properties: { ApiId: { Ref: 'Http' }, DomainName: { Ref: 'HttpDomain' }, Stage: '$default' } },
      Closed: { Type: 'AWS::ApiGatewayV2::Api', Properties: { Name: 'c', ProtocolType: 'HTTP', DisableExecuteApiEndpoint: true } },
    }),
  );
  assert.equal(exposureOf(result, 'aws_api_gateway_rest_api.Rest'), 'public');
  assert.equal(exposureOf(result, 'aws_apigatewayv2_api.Http'), 'public');
  assert.equal(exposureOf(result, 'aws_apigatewayv2_api.Closed'), 'private');
  assert.deepEqual(inbound(result), publicApis(result));
  assert.deepEqual(result.meta.unsupported, {});
});

test('手書きの CloudFormation: PRIVATE のドメインと、読めないドメインと API', () => {
  const result = fromFile(
    'template.json',
    template({
      Hidden: { Type: 'AWS::ApiGateway::RestApi', Properties: { Name: 'h', DisableExecuteApiEndpoint: true } },
      HiddenDomain: { Type: 'AWS::ApiGateway::DomainName', Properties: { DomainName: 'h.example.com', EndpointConfiguration: { Types: ['PRIVATE'] } } },
      HiddenMap: { Type: 'AWS::ApiGateway::BasePathMapping', Properties: { DomainName: { Ref: 'HiddenDomain' }, RestApiId: { Ref: 'Hidden' } } },
      Outside: { Type: 'AWS::ApiGatewayV2::Api', Properties: { Name: 'o', ProtocolType: 'HTTP', DisableExecuteApiEndpoint: true } },
      OutsideMap: { Type: 'AWS::ApiGatewayV2::ApiMapping', Properties: { ApiId: { Ref: 'Outside' }, DomainName: { Ref: 'P' }, Stage: '$default' } },
    }),
  );
  assert.equal(exposureOf(result, 'aws_api_gateway_rest_api.Hidden'), 'private');
  assert.equal(exposureOf(result, 'aws_apigatewayv2_api.Outside'), 'unknown');
  assert.deepEqual(inbound(result), []);
});

test('手書きの CloudFormation: PRIVATE の REST API は、公開のドメインに対応づけても private', () => {
  const result = fromFile(
    'template.json',
    template({
      Api: { Type: 'AWS::ApiGateway::RestApi', Properties: { Name: 'a', EndpointConfiguration: { Types: ['PRIVATE'] } } },
      Domain: { Type: 'AWS::ApiGateway::DomainName', Properties: { DomainName: 'a.example.com', ...REGIONAL } },
      Map: { Type: 'AWS::ApiGateway::BasePathMapping', Properties: { DomainName: { Ref: 'Domain' }, RestApiId: { Ref: 'Api' } } },
    }),
  );
  assert.equal(exposureOf(result, 'aws_api_gateway_rest_api.Api'), 'private');
});

const urnOf = (type, name) => `urn:pulumi:d::p::${type}::${name}`;
const pulumiResource = (type, name, inputs, propertyDependencies) => ({ urn: urnOf(type, name), type, custom: true, id: `${name}-id`, inputs, outputs: inputs, propertyDependencies });

test('手書きの Pulumi: カスタムドメインに対応づけた API は公開', () => {
  const [apiType, domainType, mappingType] = ['aws:apigatewayv2/api:Api', 'aws:apigatewayv2/domainName:DomainName', 'aws:apigatewayv2/apiMapping:ApiMapping'];
  const text = JSON.stringify({
    version: 3,
    deployment: {
      manifest: { version: '3' },
      resources: [
        pulumiResource(apiType, 'api', { name: 'api', protocolType: 'HTTP', disableExecuteApiEndpoint: true }),
        pulumiResource(domainType, 'dom', { domainName: 'dom.example.com', domainNameConfiguration: { endpointType: 'REGIONAL' } }),
        pulumiResource(mappingType, 'map', { apiId: 'api-id', domainName: 'dom-id', stage: '$default' }, { apiId: [urnOf(apiType, 'api')], domainName: [urnOf(domainType, 'dom')] }),
      ],
    },
  });
  const result = fromFile('export.json', text);
  assert.equal(exposureOf(result, result.resources.find((r) => r.type === 'aws_apigatewayv2_api').id), 'public');
  assert.deepEqual(result.meta.unsupported, {});
});
