import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factsWithSource, refsIn } from '../../../../test/support/inputs/terraform.mjs';

const outputOf = (...references) => ({ expression: { references } });
const block = (address) => ({ address, mode: 'managed', type: address.split('.').at(-2), name: address.split('.').at(-1), expressions: {} });
const planned = (address) => ({ address, mode: 'managed', type: address.split('.').at(-2), name: address.split('.').at(-1), values: {} });

function refsFromRoot(net, plannedAddresses, references) {
  const plan = {
    configuration: { root_module: { resources: [{ ...block('aws_instance.app'), expressions: { subnet_id: { references } } }], module_calls: { net: { expressions: {}, module: net } } } },
    planned_values: { root_module: { resources: [planned('aws_instance.app')], child_modules: [{ address: 'module.net', resources: plannedAddresses.map(planned) }] } },
  };
  return refsIn(factsWithSource(plan), 'aws_instance.app');
}

test('子モジュール全体を返す output（output "inner" { value = module.vpc }）は、参照の残りでその子の output に絞る', () => {
  const vpc = {
    resources: [block('aws_subnet.private'), block('aws_subnet.public')],
    outputs: { private_subnets: outputOf('aws_subnet.private'), public_subnets: outputOf('aws_subnet.public') },
  };
  const wrapper = { module_calls: { vpc: { expressions: {}, module: vpc } }, outputs: { inner: outputOf('module.vpc') } };
  const subnets = ['module.net.module.vpc.aws_subnet.private', 'module.net.module.vpc.aws_subnet.public'];
  assert.deepEqual(refsFromRoot(wrapper, subnets, ['module.net.inner.private_subnets', 'module.net.inner', 'module.net']), ['module.net.module.vpc.aws_subnet.private']);
  assert.deepEqual(refsFromRoot(wrapper, subnets, ['module.net.inner']).sort(), subnets);
});

test('詳しい参照と並ぶ粗い module.x（value = module.inner.sg）は、残りで書き換えない', () => {
  const inner = { resources: [block('aws_security_group.this'), block('aws_vpc.this')], outputs: { sg: outputOf('aws_security_group.this'), id: outputOf('aws_vpc.this.id', 'aws_vpc.this') } };
  const wrapper = { module_calls: { inner: { expressions: {}, module: inner } }, outputs: { sg: outputOf('module.inner.sg', 'module.inner') } };
  const addresses = ['module.net.module.inner.aws_security_group.this', 'module.net.module.inner.aws_vpc.this'];
  assert.deepEqual(refsFromRoot(wrapper, addresses, ['module.net.sg.id']), ['module.net.module.inner.aws_security_group.this']);
});

test('子にその名前の output が無いもの（for 式・オブジェクトの output）は絞らず、今までどおり辿る', () => {
  const subnets = { resources: [block('aws_subnet.this')], outputs: { id: outputOf('aws_subnet.this.id', 'aws_subnet.this') } };
  const wrapper = { module_calls: { subnets: { expressions: {}, module: subnets } }, outputs: { subnet_ids: outputOf('module.subnets'), o: outputOf('module.subnets') } };
  const addresses = ['module.net.module.subnets.aws_subnet.this'];
  assert.deepEqual(refsFromRoot(wrapper, addresses, ['module.net.subnet_ids.app']), addresses);
  assert.deepEqual(refsFromRoot(wrapper, addresses, ['module.net.o.vpc']), addresses);
});
