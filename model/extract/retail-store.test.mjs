// 公式の小売サンプル（aws-containers/retail-store-sample-app）で見つかった読み取りの抜けの回帰テスト。入力は手書きで、サンプルの形を小さくしたもの
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScopes, createResolver } from './scopes.mjs';
import { extractFacts } from './facts.mjs';
import { reference, toPlan } from './iac/intermediate.mjs';

test('子モジュール全体を返す output（output "inner" { value = module.vpc }）は、参照の残りでその子の output に絞る', () => {
  const vpc = {
    resources: [{ address: 'aws_subnet.private' }, { address: 'aws_subnet.public' }],
    outputs: { private_subnets: { expression: { references: ['aws_subnet.private'] } }, public_subnets: { expression: { references: ['aws_subnet.public'] } } },
  };
  const wrapper = { module_calls: { vpc: { module: vpc } }, outputs: { inner: { expression: { references: ['module.vpc'] } } } };
  const scopes = buildScopes({ module_calls: { net: { module: wrapper } } });
  const blocks = new Set(['module.net.module.vpc.aws_subnet.private', 'module.net.module.vpc.aws_subnet.public']);
  const resolve = createResolver(scopes, blocks, {});
  assert.deepEqual(resolve(['module.net.inner.private_subnets', 'module.net.inner', 'module.net'], scopes[0]), ['module.net.module.vpc.aws_subnet.private']);
  // 残りが無ければ、今までどおり子の output をすべて辿る
  assert.deepEqual(resolve(['module.net.inner'], scopes[0]).sort(), [...blocks].sort());
});

test('シークレットの値に接続先が書かれていれば、そのシークレットを読む側は接続先も参照している', () => {
  const resources = [
    { type: 'aws_db_instance', name: 'db', values: { identifier: 'db' } },
    { type: 'aws_secretsmanager_secret', name: 's', values: { name: 'db-conn' } },
    { type: 'aws_secretsmanager_secret_version', name: 'v', values: {}, expressions: { secret_id: reference('aws_secretsmanager_secret.s'), secret_string: { references: ['aws_db_instance.db.address', 'aws_db_instance.db'] } } },
    { type: 'aws_lambda_function', name: 'fn', values: { function_name: 'fn' }, expressions: { environment: [{ variables: { references: ['aws_secretsmanager_secret_version.v.arn', 'aws_secretsmanager_secret_version.v'] } }] } },
  ];
  const facts = extractFacts(toPlan({ resources, generatedFrom: 'test' }));
  const refs = facts.relations.filter((r) => r.type === 'references' && r.from === 'aws_lambda_function.fn').map((r) => r.to).sort();
  assert.deepEqual(refs, ['aws_db_instance.db', 'aws_secretsmanager_secret.s']);
});
