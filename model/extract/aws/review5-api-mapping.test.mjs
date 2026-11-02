// PR #1 の 5 回目のレビューの指摘の回帰テスト: 参照はあるが API に解決しない対応づけ。
// 入力は model/fixtures/review/fix4-secret/api/ の実際の terraform plan を、テストの中で手書きで変えたもの。CloudFormation はこのファイルの手書きの入力
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { readStack } from '../iac/load.mjs';

const plan = JSON.parse(readFileSync(fileURLToPath(new URL('../../fixtures/review/fix4-secret/api/plan.json', import.meta.url)), 'utf8'));
const exposureOf = (facts, id) => facts.resources.find((r) => r.id === id)?.exposure;

/** 対応づけの api_id を、別の書き方の参照にする */
function withApiId(address, references) {
  const doc = structuredClone(plan);
  const change = doc.resource_changes.find((c) => c.address === address);
  doc.configuration.root_module.resources.find((r) => r.address === address).expressions.api_id = { references };
  change.change.after_unknown.api_id = true;
  return doc;
}

test('手書き: 参照はあるが API に解決しない対応づけは、付け先不明として private と決めない', () => {
  const facts = extractFacts(withApiId('aws_apigatewayv2_api_mapping.mapped', ['var.external_api']));
  assert.equal(exposureOf(facts, 'aws_apigatewayv2_api.closed'), 'unknown');
  assert.equal(exposureOf(facts, 'aws_api_gateway_rest_api.private_domain'), 'unknown');
});

test('手書き: REST API の対応づけ（base path）が解決しなければ、REST API だけが決まらない', () => {
  const facts = extractFacts(withApiId('aws_api_gateway_base_path_mapping.mapped', ['var.external_api']));
  assert.equal(exposureOf(facts, 'aws_api_gateway_rest_api.private_domain'), 'unknown');
  assert.equal(exposureOf(facts, 'aws_apigatewayv2_api.closed'), 'private');
});

test('手書き: API を指す対応づけだけなら、ほかの API は private のまま', () => {
  assert.equal(exposureOf(extractFacts(plan), 'aws_apigatewayv2_api.closed'), 'private');
});

test('手書きの CloudFormation: ステージの属性を経由した対応づけも、private と決めない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-map-'));
  try {
    const path = join(dir, 'template.json');
    writeFileSync(path, JSON.stringify({
      Resources: {
        Api: { Type: 'AWS::ApiGatewayV2::Api', Properties: { Name: 'a', ProtocolType: 'HTTP', DisableExecuteApiEndpoint: true } },
        Stage: { Type: 'AWS::ApiGatewayV2::Stage', Properties: { ApiId: { Ref: 'Api' }, StageName: '$default' } },
        Domain: { Type: 'AWS::ApiGatewayV2::DomainName', Properties: { DomainName: 'a.example.com', DomainNameConfigurations: [{ EndpointType: 'REGIONAL' }] } },
        Map: { Type: 'AWS::ApiGatewayV2::ApiMapping', Properties: { ApiId: { 'Fn::GetAtt': ['Stage', 'ApiId'] }, DomainName: { Ref: 'Domain' }, Stage: '$default' } },
      },
    }));
    const { plan: read, sources, ...scanned } = readStack(path);
    assert.equal(exposureOf(extractFacts(read, sources, scanned), 'aws_apigatewayv2_api.Api'), 'unknown');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
