import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pulumiExport, pulumiFacts, pulumiRead } from '../../../support/cfn-pulumi.mjs';

const urn = (type, name) => `urn:pulumi:d::p::${type}::${name}`;
const custom = (type, name, inputs, extra = {}) => ({ urn: urn(type, name), type, custom: true, id: name, inputs, outputs: inputs, ...extra });
const BUCKET = 'aws:s3/bucketV2:BucketV2';
const ACL = 'aws:s3/bucketAclV2:BucketAclV2';
const BLOCK = 'aws:s3/bucketPublicAccessBlock:BucketPublicAccessBlock';

const factsOf = (resources) => pulumiFacts(pulumiExport(resources));
const typesOf = (tokens) => pulumiRead(pulumiExport(tokens.map((type, i) => custom(type, `r${i}`, {})))).plan.planned_values.root_module.resources.map((r) => r.type);

test('手書き: BucketAclV2 の公開 ACL が公開の事実になる', () => {
  const facts = factsOf([custom(BUCKET, 'b', { bucket: 'pub' }), custom(ACL, 'a', { bucket: 'pub', acl: 'public-read' }, { propertyDependencies: { bucket: [urn(BUCKET, 'b')] } })]);
  assert.equal(facts.resources.find((r) => r.type === 'aws_s3_bucket').exposure, 'public');
  assert.deepEqual(facts.meta.unsupported, {});
});

test('手書き: 公開ブロックのあるバケットの ACL は公開にならない', () => {
  const facts = factsOf([
    custom(BUCKET, 'c', { bucket: 'blocked' }),
    custom(ACL, 'a', { bucket: 'blocked', acl: 'public-read' }, { propertyDependencies: { bucket: [urn(BUCKET, 'c')] } }),
    custom(BLOCK, 'p', { bucket: 'blocked', blockPublicAcls: true, ignorePublicAcls: true }, { propertyDependencies: { bucket: [urn(BUCKET, 'c')] } }),
  ]);
  assert.notEqual(facts.resources.find((r) => r.type === 'aws_s3_bucket').exposure, 'public');
});

test('表に書かれたどの種類も _legacy の種類にならない（AWS、GCP、Azure）', () => {
  for (const name of ['aws', 'gcp', 'azure']) {
    const tokens = Object.keys(JSON.parse(readFileSync(new URL(`../../../../model/extract/iac/pulumi/tables/${name}.json`, import.meta.url), 'utf8')).types);
    assert.ok(tokens.length > 0, name);
    assert.deepEqual(typesOf(tokens).filter((type) => type.endsWith('_legacy')), [], name);
  }
});

test('V2 の種類は本来の種類の名前になる', () => {
  const tokens = {
    [ACL]: 'aws_s3_bucket_acl',
    'aws:s3/bucketVersioningV2:BucketVersioningV2': 'aws_s3_bucket_versioning',
    'aws:s3/bucketServerSideEncryptionConfigurationV2:BucketServerSideEncryptionConfigurationV2': 'aws_s3_bucket_server_side_encryption_configuration',
    'azure:eventhub/queue:Queue': 'azurerm_servicebus_queue',
    'azure:role/assignment:Assignment': 'azurerm_role_assignment',
    'gcp:bigquery/appProfile:AppProfile': 'google_bigtable_app_profile',
  };
  assert.deepEqual(typesOf(Object.keys(tokens)), Object.values(tokens));
});
