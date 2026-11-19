// モジュールの output を辿る規則の回帰テスト（公式の小売サンプルで見つかった形を小さくした手書きの入力）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScopes, createResolver } from './scopes.mjs';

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

const outputOf = (...references) => ({ expression: { references } });

test('詳しい参照と並ぶ粗い module.x（value = module.inner.sg）は、残りで書き換えない', () => {
  const inner = { resources: [{ address: 'aws_security_group.this' }, { address: 'aws_vpc.this' }], outputs: { sg: outputOf('aws_security_group.this'), id: outputOf('aws_vpc.this.id', 'aws_vpc.this') } };
  const scopes = buildScopes({ module_calls: { net: { module: { module_calls: { inner: { module: inner } }, outputs: { sg: outputOf('module.inner.sg', 'module.inner') } } } } });
  const resolve = createResolver(scopes, new Set(['module.net.module.inner.aws_security_group.this', 'module.net.module.inner.aws_vpc.this']), {});
  assert.deepEqual(resolve(['module.net.sg.id'], scopes[0]), ['module.net.module.inner.aws_security_group.this']);
});

test('子にその名前の output が無いもの（for 式・オブジェクトの output）は絞らず、今までどおり辿る', () => {
  const subnets = { resources: [{ address: 'aws_subnet.this' }], outputs: { id: outputOf('aws_subnet.this.id', 'aws_subnet.this') } };
  const wrapper = { module_calls: { subnets: { module: subnets } }, outputs: { subnet_ids: outputOf('module.subnets'), o: outputOf('module.subnets') } };
  const scopes = buildScopes({ module_calls: { net: { module: wrapper } } });
  const resolve = createResolver(scopes, new Set(['module.net.module.subnets.aws_subnet.this']), {});
  assert.deepEqual(resolve(['module.net.subnet_ids.app'], scopes[0]), ['module.net.module.subnets.aws_subnet.this']);
  assert.deepEqual(resolve(['module.net.o.vpc'], scopes[0]), ['module.net.module.subnets.aws_subnet.this']);
});
