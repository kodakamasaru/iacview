import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../extract/facts.mjs';
import { deriveModel } from '../../model.mjs';
import { cfg, makePlan, refs, val } from '../../../../test/support/inputs/model.mjs';

const vpcRef = refs('aws_vpc.v.id', 'aws_vpc.v');
const plan = makePlan({
  root: {
    resources: [
      cfg('aws_vpc.v', 'aws_vpc'),
      cfg('aws_subnet.db', 'aws_subnet', { vpc_id: vpcRef }),
      cfg('aws_security_group.one', 'aws_security_group', { vpc_id: vpcRef }),
      cfg('aws_security_group.two', 'aws_security_group', { vpc_id: vpcRef }),
      cfg('aws_db_subnet_group.g', 'aws_db_subnet_group', { subnet_ids: refs('aws_subnet.db.id', 'aws_subnet.db') }),
      cfg('aws_db_instance.db', 'aws_db_instance', { db_subnet_group_name: refs('aws_db_subnet_group.g.name', 'aws_db_subnet_group.g'), vpc_security_group_ids: refs('aws_security_group.one.id', 'aws_security_group.one', 'aws_security_group.two.id', 'aws_security_group.two') }),
      cfg('aws_s3_bucket.a', 'aws_s3_bucket'),
      cfg('aws_s3_bucket.b', 'aws_s3_bucket'),
    ],
  },
  planned: [
    val('aws_vpc.v', 'aws_vpc', { cidr_block: '10.0.0.0/16' }),
    val('aws_subnet.db', 'aws_subnet', { cidr_block: '10.0.1.0/24' }),
    val('aws_security_group.one', 'aws_security_group', { name: 'sg1' }),
    val('aws_security_group.two', 'aws_security_group', { name: 'sg2' }),
    val('aws_db_subnet_group.g', 'aws_db_subnet_group'),
    val('aws_db_instance.db', 'aws_db_instance', { identifier: 'db' }),
    val('aws_s3_bucket.a', 'aws_s3_bucket', { bucket: 'a' }),
    val('aws_s3_bucket.b', 'aws_s3_bucket', { bucket: 'b' }),
  ],
});
const findings = [{ target: 'aws_db_instance.db', severity: 'warning' }, { target: 'aws_db_instance.db', severity: 'warning' }];
const facets = deriveModel(extractFacts(plan), findings).views.index.facets;
const of = (key) => facets.find((f) => f.key === key);

test('索引の絞り込み: 置き場所はネットワークと層で、外と「なし」は最後に置く', () => {
  assert.deepEqual(of('place').values, { 'aws_db_instance.db': ['v / db'], 'aws_vpc.v': ['v'], 'aws_s3_bucket.a': ['VPC外'], 'aws_s3_bucket.b': ['VPC外'] });
  assert.equal(of('place').order.at(-1), 'VPC外');
  assert.deepEqual(of('firewall').values['aws_db_instance.db'], ['sg1', 'sg2']);
  assert.equal(of('firewall').order.at(-1), 'なし');
});

test('索引の絞り込み: 機能は決まった順、種類は数の多い順、問題は指摘の重大度をそのまま使う', () => {
  assert.deepEqual(of('section').order, ['データ', 'ネットワーク']);
  assert.deepEqual(of('kind').order, ['S3', 'RDS', 'VPC']);
  assert.deepEqual(of('finding').values['aws_db_instance.db'], ['警告']);
  assert.deepEqual(of('finding').values['aws_s3_bucket.a'], []);
  assert.deepEqual(of('finding').order, ['警告']);
});
