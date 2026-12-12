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

function planWithSecretIngressRange(range) {
  const group = { address: 'aws_security_group.s', type: 'aws_security_group', name: 's', mode: 'managed', values: { name: 's', egress: [], ingress: [{ from_port: 443, to_port: 443, protocol: 'tcp', cidr_blocks: [range] }] } };
  const app = { address: 'aws_instance.app', type: 'aws_instance', name: 'app', mode: 'managed', values: { ami: 'a', instance_type: 't3.micro' } };
  return {
    variables: { office: { value: range } },
    configuration: {
      root_module: {
        variables: { office: { sensitive: true } },
        resources: [
          { address: group.address, type: group.type, name: group.name, mode: 'managed', expressions: {} },
          { address: app.address, type: app.type, name: app.name, mode: 'managed', expressions: { vpc_security_group_ids: { references: ['aws_security_group.s.id', 'aws_security_group.s'] } } },
        ],
      },
      provider_config: { aws: { expressions: { region: { constant_value: 'ap-northeast-1' } } } },
    },
    planned_values: { root_module: { resources: [group, app] } },
    resource_changes: [],
  };
}

test('関係の id の中で -> の直前にある sensitive な値も伏せる', () => {
  const facts = extractFacts(planWithSecretIngressRange(SECRET_RANGES[0]));
  const allow = facts.relations.filter((r) => r.type === 'firewall-allow');
  assert.equal(allow.length, 1);
  assert.ok(!JSON.stringify(facts).includes(SECRET_RANGES[0]), allow[0].id);
});
