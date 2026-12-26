import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../extract/facts.mjs';
import { cfg, makePlan, pairsOf, refs, val } from '../../test/support/inputs/model.mjs';
import { buildModel } from '../../test/support/inputs/input.mjs';

const sgRef = (name) => refs(`aws_security_group.${name}.id`, `aws_security_group.${name}`);
const subnetRefs = (names) => refs(...names.flatMap((n) => [`aws_subnet.${n}.id`, `aws_subnet.${n}`]));

function egressPlan(cidr, subnets) {
  const names = Object.keys(subnets);
  return makePlan({
    root: {
      resources: [
        cfg('aws_security_group.a', 'aws_security_group'),
        cfg('aws_security_group.b', 'aws_security_group'),
        ...names.map((n) => cfg(`aws_subnet.${n}`, 'aws_subnet')),
        cfg('aws_instance.a', 'aws_instance', { vpc_security_group_ids: sgRef('a') }),
        cfg('aws_lambda_function.b', 'aws_lambda_function', { vpc_config: [{ subnet_ids: subnetRefs(names), security_group_ids: sgRef('b') }] }),
        cfg('aws_vpc_security_group_ingress_rule.b', 'aws_vpc_security_group_ingress_rule', { security_group_id: sgRef('b'), referenced_security_group_id: sgRef('a') }),
        cfg('aws_vpc_security_group_egress_rule.a', 'aws_vpc_security_group_egress_rule', { security_group_id: sgRef('a') }),
      ],
    },
    planned: [
      val('aws_security_group.a', 'aws_security_group'),
      val('aws_security_group.b', 'aws_security_group'),
      ...names.map((n) => val(`aws_subnet.${n}`, 'aws_subnet', subnets[n] === null ? {} : { cidr_block: subnets[n] })),
      val('aws_instance.a', 'aws_instance'),
      val('aws_lambda_function.b', 'aws_lambda_function', { function_name: 'b' }),
      val('aws_vpc_security_group_ingress_rule.b', 'aws_vpc_security_group_ingress_rule', { ip_protocol: 'tcp', from_port: 443, to_port: 443, referenced_security_group_id: 'sg-a' }),
      val('aws_vpc_security_group_egress_rule.a', 'aws_vpc_security_group_egress_rule', { ip_protocol: 'tcp', from_port: 443, to_port: 443, cidr_ipv4: cidr }),
    ],
  });
}

const blocked = (cidr, subnets) => pairsOf(extractFacts(egressPlan(cidr, subnets)), 'egress-blocked').length > 0;

test('送信先の CIDR が相手のサブネットと離れていれば届かない組にし、含むか一部でも重なれば届かないとは言わない', () => {
  assert.equal(blocked('172.16.0.0/12', { app: '10.0.1.0/24' }), true);
  assert.equal(blocked('10.0.0.0/8', { app: '10.0.1.0/24', db: '10.2.0.0/16' }), false);
  assert.equal(blocked('0.0.0.0/0', { app: '192.168.0.0/24' }), false);
  assert.equal(blocked('10.0.1.0/25', { app: '10.0.1.0/24' }), false);
  assert.equal(blocked('10.0.0.0/16', { app: '10.0.1.0/24', other: '10.1.0.0/24' }), false);
  assert.equal(blocked('10.0.1.5', { app: '10.0.1.0/24' }), false);
});

test('読めない値や範囲として正しくない値は、届かないとは言わない', () => {
  ['::/0', '10.0.0.0/33', '300.0.0.0/8', 'Storage'].forEach((cidr) => assert.equal(blocked(cidr, { app: '10.0.1.0/24' }), false, cidr));
  assert.equal(blocked('10.0.0.0/8', { app: 'fd00::/8' }), false);
  assert.equal(blocked('172.16.0.0/12', {}), false);
});

test('実体の範囲は置かれたサブネットからたどり、読めないサブネットがあれば全体を比べない', () => {
  assert.equal(blocked('172.16.0.0/12', { app: '10.0.1.0/24', other: '10.0.2.0/24' }), true);
  assert.equal(blocked('172.16.0.0/12', { app: '10.0.1.0/24', lost: null }), false);
});

function ingressFromCidr(cidr) {
  const vpcRef = refs('aws_vpc.v.id', 'aws_vpc.v');
  return makePlan({
    root: {
      resources: [
        cfg('aws_vpc.v', 'aws_vpc'),
        cfg('aws_subnet.app', 'aws_subnet', { vpc_id: vpcRef }),
        cfg('aws_security_group.app', 'aws_security_group', { vpc_id: vpcRef }),
        cfg('aws_security_group.db', 'aws_security_group', { vpc_id: vpcRef }),
        cfg('aws_instance.app', 'aws_instance', { subnet_id: refs('aws_subnet.app.id', 'aws_subnet.app'), vpc_security_group_ids: sgRef('app') }),
        cfg('aws_db_instance.db', 'aws_db_instance', { vpc_security_group_ids: sgRef('db') }),
      ],
    },
    planned: [
      val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
      val('aws_subnet.app', 'aws_subnet', { cidr_block: '10.0.1.0/24' }),
      val('aws_security_group.app', 'aws_security_group'),
      val('aws_security_group.db', 'aws_security_group', { ingress: [{ protocol: 'tcp', from_port: 3306, to_port: 3306, cidr_blocks: [cidr], security_groups: [] }] }),
      val('aws_instance.app', 'aws_instance'),
      val('aws_db_instance.db', 'aws_db_instance', { identifier: 'db' }),
    ],
  });
}

test('CIDR からの許可は、その CIDR がサブネットを含むときだけサブネット層からの通信にする', () => {
  const sourcesOf = (cidr) => buildModel(ingressFromCidr(cidr)).views.network.edges.filter((e) => e.target === 'aws_db_instance.db').map((e) => e.source);
  assert.deepEqual(sourcesOf('10.0.0.0/20'), ['tier:aws_vpc.v:aws_subnet.app']);
  assert.deepEqual(sourcesOf('10.0.1.0/25'), ['cidr:10.0.1.0/25']);
  assert.deepEqual(sourcesOf('172.16.0.0/12'), ['cidr:172.16.0.0/12']);
});
