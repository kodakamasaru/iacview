import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexFacets } from '../../model/derive/indexFacets.mjs';

const nodes = [{ id: 'db', kind: 'RDS', section: 'data' }, { id: 'net', kind: 'VPC', section: 'network' }, { id: 'a', kind: 'S3', section: 'data' }, { id: 'b', kind: 'S3', section: 'data' }];
const facets = indexFacets(nodes, {
  sections: [{ key: 'data', label: 'データ' }, { key: 'network', label: 'ネットワーク' }],
  labels: { place: '置き場所', region: 'リージョン', account: 'アカウント', firewall: 'SG', role: 'ロール' },
  outside: '外',
  isNetwork: (id) => id === 'net',
  parents: { db: 'tier', tier: 'net', net: 'region' },
  nameOf: (id) => id,
  regionOf: () => 'tokyo',
  accountOf: () => 'main',
  firewalls: { db: ['sg1', 'sg2'] },
  roles: {},
  findings: [{ target: 'db', severity: 'warning' }, { target: 'db', severity: 'warning' }],
});
const of = (key) => facets.find((f) => f.key === key);

test('索引の絞り込み: 置き場所はネットワークと層で、外と「なし」は最後に置く', () => {
  assert.deepEqual(of('place').values, { db: ['net / tier'], net: ['net'], a: ['外'], b: ['外'] });
  assert.equal(of('place').order.at(-1), '外');
  assert.deepEqual(of('firewall').values.db, ['sg1', 'sg2']);
  assert.equal(of('firewall').order.at(-1), 'なし');
});

test('索引の絞り込み: 機能は決まった順、問題は指摘の重大度をそのまま使う', () => {
  assert.deepEqual(of('section').order, ['データ', 'ネットワーク']);
  assert.deepEqual(of('finding').values.db, ['警告']);
  assert.deepEqual(of('finding').values.a, []);
  assert.deepEqual(of('finding').order, ['警告']);
});
