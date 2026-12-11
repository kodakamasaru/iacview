import { test } from 'node:test';
import assert from 'node:assert/strict';
import { denyBlockedPaths, samePorts } from '../../model/extract/egress.mjs';

const tcp = { protocol: 'tcp', from: 443, to: 443 };
const all = { protocol: 'all' };
const member = (from, to) => ({ id: `in:${from}->${to}`, type: 'in-firewall', from, to, detail: {}, evidence: [] });
const allow = { id: 'allow', type: 'firewall-allow', from: 'group-a', to: 'group-b', detail: { ports: tcp }, evidence: [] };
const egress = (detail) => ({ id: `egress:${detail.priority}`,  type: 'firewall-egress', from: 'a', to: 'cidr:0.0.0.0/0', detail: { ports: all, access: 'deny', wide: true, priority: 1000, ...detail }, evidence: [] });
const base = [allow, member('a', 'group-a'), member('b', 'group-b')];
const pairs = (extra) => denyBlockedPaths([...base, ...extra]).map((r) => [r.from, r.to]);

test('全宛先の拒否があれば届かない', () => {
  assert.deepEqual(pairs([egress({})]), [['a', 'b']]);
});

test('拒否より優先する許可があれば、届かないとは言わない', () => {
  assert.deepEqual(pairs([egress({}), egress({ access: 'allow', priority: 100, ports: tcp, wide: false, cidr: '10.0.0.0/8' })]), []);
});

test('同じか低い優先度の許可は、拒否に負ける', () => {
  assert.deepEqual(pairs([egress({}), egress({ access: 'allow', priority: 1000, ports: tcp })]), [['a', 'b']]);
});

test('拒否が許可のポートを覆わなければ、届かないとは言わない', () => {
  assert.deepEqual(pairs([egress({ ports: { protocol: 'tcp', from: 80, to: 80 } })]), []);
});

test('宛先が一部の拒否と、読めないルールでは言い切らない', () => {
  assert.deepEqual(pairs([egress({ wide: false })]), []);
  assert.deepEqual(pairs([egress({}), egress({ unread: true, priority: 1 })]), []);
});

test('送信のルールが無ければ、届かないとは言わない', () => {
  assert.deepEqual(pairs([]), []);
});

test('ファイアウォールに付いた拒否も、そのメンバーに効く', () => {
  const onFirewall = { ...egress({}), from: 'group-a' };
  assert.deepEqual(pairs([onFirewall]), [['a', 'b']]);
});

test('組ごとに独立に効く: 別の組の許可は、拒否を打ち消さない', () => {
  const nsg = (id, from, detail) => ({ id, type: 'firewall-egress', from, to: 'cidr:0.0.0.0/0', detail: { ports: all, access: 'deny', wide: true, priority: 1000, ...detail }, evidence: [] });
  const groups = [member('a', 'nic'), member('a', 'subnet')];
  assert.deepEqual(pairs([...groups, nsg('d', 'nic', {}), nsg('p', 'subnet', { access: 'allow', priority: 100, cidr: '0.0.0.0/0' })]), [['a', 'b']]);
});

test('宛先がファイアウォールの拒否は、そのメンバーへの通信だけを止める', () => {
  const toGroup = (group) => ({ id: 'd', type: 'firewall-egress', from: 'a', to: group, detail: { ports: all, access: 'deny', wide: false, priority: 1000 }, evidence: [] });
  assert.deepEqual(pairs([toGroup('group-b')]), [['a', 'b']]);
  assert.deepEqual(pairs([toGroup('other')]), []);
});

test('拒否の CIDR が相手のサブネットを含めば止まる。重ならなければ止まらない', () => {
  const rule = (cidr) => egress({ wide: false, cidr, to: `cidr:${cidr}` });
  const ranges = (node) => (node === 'b' ? ['10.0.2.0/24'] : ['10.0.1.0/24']);
  const paths = (extra) => denyBlockedPaths([...base, ...extra], ranges).map((r) => [r.from, r.to]);
  assert.deepEqual(paths([rule('10.0.0.0/8')]), [['a', 'b']]);
  assert.deepEqual(paths([rule('192.168.0.0/16')]), []);
  assert.deepEqual(paths([rule('10.0.2.128/25')]), [], '一部だけの重なりでは言い切らない');
});

test('許可の CIDR が相手のサブネットと重ならなければ、拒否を打ち消さない。送信元の CIDR も同じ', () => {
  const ranges = (node) => (node === 'b' ? ['10.0.2.0/24'] : ['10.0.1.0/24']);
  const paths = (extra) => denyBlockedPaths([...base, ...extra], ranges).map((r) => [r.from, r.to]);
  const allow = (detail) => egress({ access: 'allow', priority: 100, ports: tcp, wide: false, ...detail });
  assert.deepEqual(paths([egress({}), allow({ cidr: '172.16.0.0/12' })]), [['a', 'b']]);
  assert.deepEqual(paths([egress({}), allow({ cidr: '10.0.2.0/24' })]), []);
  assert.deepEqual(paths([egress({ sourceCidrs: ['10.0.1.0/24'] })]), [['a', 'b']]);
  assert.deepEqual(paths([egress({ sourceCidrs: ['10.0.9.0/24'] })]), []);
  assert.deepEqual(paths([egress({ sourceCidrs: ['AzureLoadBalancer'] })]), [], '読めない値では言い切らない');
});

test('読めないポートは重なるとみなす', () => {
  assert.ok(samePorts({ protocol: 'tcp' }, { protocol: 'tcp', from: 443, to: 443 }));
  assert.ok(samePorts({ protocol: undefined }, { protocol: 'tcp', from: 443, to: 443 }));
  assert.ok(!samePorts({ protocol: 'tcp', from: 80, to: 80 }, { protocol: 'tcp', from: 443, to: 443 }));
  assert.ok(!samePorts({ protocol: 'udp', from: 443, to: 443 }, { protocol: 'tcp', from: 443, to: 443 }));
});
