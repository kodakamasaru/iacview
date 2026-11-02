import { test } from 'node:test';
import assert from 'node:assert/strict';
import { denyBlockedPaths } from './egress.mjs';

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
