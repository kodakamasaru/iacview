import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../model/extract/facts.mjs';

const SECRET_RANGES = ['10.1.0.0/16', '10.2.0.0/16'];

function planWithSecretEgressRanges() {
  const group = { address: 'aws_security_group.s', type: 'aws_security_group', name: 's', mode: 'managed', values: { name: 's', ingress: [], egress: [{ from_port: 443, to_port: 443, protocol: 'tcp', cidr_blocks: SECRET_RANGES }] } };
  return {
    variables: { a: { value: SECRET_RANGES[0] }, b: { value: SECRET_RANGES[1] } },
    configuration: {
      root_module: { variables: { a: { sensitive: true }, b: { sensitive: true } }, resources: [{ address: group.address, type: group.type, name: group.name, mode: 'managed', expressions: {} }] },
      provider_config: { aws: { expressions: { region: { constant_value: 'ap-northeast-1' } } } },
    },
    planned_values: { root_module: { resources: [group] } },
    resource_changes: [],
  };
}

test('sensitive な値を伏せて同じ形になった 2 つの関係も、別の id のまま残る', () => {
  const egress = extractFacts(planWithSecretEgressRanges()).relations.filter((r) => r.type === 'firewall-egress');
  assert.equal(egress.length, 2);
  assert.ok(egress.every((r) => SECRET_RANGES.every((range) => !r.id.includes(range))));
  assert.equal(new Set(egress.map((r) => r.id)).size, 2);
});
