import test from 'node:test';
import assert from 'node:assert/strict';
import { toPlan } from '../../../iac/intermediate.mjs';
import { factsWithSource } from '../../../test/support/inputs/terraform.mjs';

const configOf = (values, { unknown, expressions, sensitive } = {}) => {
  const resource = { type: 'aws_ecs_service', name: 's', values, ...(unknown ? { unknown } : {}), ...(expressions ? { expressions } : {}), ...(sensitive ? { sensitive } : {}) };
  return factsWithSource(toPlan({ resources: [resource] })).configs['aws_ecs_service.s'].config;
};

test('空の値は出さず、false と 0 は設定として出す', () => {
  assert.deepEqual(configOf({ a: null, b: '', c: [], d: false, e: 0, tags_all: { x: 'y' } }), [{ key: 'd', value: 'false' }, { key: 'e', value: '0' }]);
});

test('Terraform の動作オプションと同じ内容の別表現は出さない', () => {
  const entries = configOf({ force_destroy: false, skip_destroy: false, revoke_rules_on_delete: false, wait_for_steady_state: false, track_latest: false, json: '{}', statement: [{ sid: 'a' }] });
  assert.deepEqual(entries.map((e) => e.key), ['statement']);
});

test('ネストしたブロックを開き、1 つだけのブロックは番号の段を挟まない', () => {
  const [one] = configOf({ vpc_config: [{ subnet_ids: ['a', 'b'] }] });
  assert.deepEqual(one, { key: 'vpc_config', children: [{ key: 'subnet_ids', value: 'a, b' }] });
  const [two] = configOf({ ingress: [{ port: 80 }, { port: 443 }] });
  assert.deepEqual(two.children.map((c) => c.key), ['1', '2']);
});

test('JSON の文字列は開く', () => {
  const [policy] = configOf({ policy: '{"Version":"2012-10-17","Statement":[{"Effect":"Allow"}]}' });
  assert.deepEqual(policy.children, [{ key: 'Statement', children: [{ key: 'Effect', value: 'Allow' }] }, { key: 'Version', value: '2012-10-17' }]);
});

test('未確定の値は、参照が書かれていれば参照先を出し、計算される値は出さない', () => {
  const entries = configOf({}, { unknown: { arn: true, cluster_id: true }, expressions: { cluster_id: { references: ['aws_ecs_cluster.main.id', 'aws_ecs_cluster.main'] } } });
  assert.deepEqual(entries, [{ key: 'cluster_id', value: 'aws_ecs_cluster.main.id', pending: true }]);
});

test('ブロックの中の未確定の値も、同じ位置の式の参照を出す', () => {
  const [lb] = configOf(
    { load_balancer: [{ container_port: 8080 }] },
    { unknown: { load_balancer: [{ target_group_arn: true }] }, expressions: { load_balancer: [{ target_group_arn: { references: ['aws_lb_target_group.api.arn', 'aws_lb_target_group.api'] } }] } },
  );
  assert.deepEqual(lb.children, [{ key: 'container_port', value: '8080' }, { key: 'target_group_arn', value: 'aws_lb_target_group.api.arn', pending: true }]);
});

test('伏せた値はそのままで、別の属性に書かれた機密の文字列も伏せる', () => {
  const entries = configOf({ password: 'hunter22', note: 'pass=hunter22', doc: '{"key":"hunter22"}' }, { sensitive: { password: true } });
  assert.ok(!JSON.stringify(entries).includes('hunter22'));
  assert.equal(entries.find((e) => e.key === 'password').value, '(sensitive)');
});
