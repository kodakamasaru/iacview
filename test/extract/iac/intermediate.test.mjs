import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPlan } from '../../../model/extract/iac/intermediate.mjs';

const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'b' } };

test('中間形の知らないフィールドは、黙って捨てずに止める', () => {
  assert.throws(() => toPlan({ resources: [{ ...bucket, sensitiveValues: { bucket: true } }] }), /sensitiveValues/);
  assert.throws(() => toPlan({ resources: [bucket], provider: {} }), /provider/);
});

test('中間形のリソースには種類と名前が要り、mode は managed か data', () => {
  assert.throws(() => toPlan({ resources: [{ type: 'aws_s3_bucket' }] }), /name/);
  assert.throws(() => toPlan({ resources: [{ ...bucket, mode: 'resource' }] }), /resource/);
});

test('表示名は label、未確定は after_unknown、伏せた値は sensitive_values に入る', () => {
  const plan = toPlan({ resources: [{ ...bucket, label: 'Logs', unknown: { arn: true }, sensitive: { bucket: true } }] });
  const [planned] = plan.planned_values.root_module.resources;
  assert.deepEqual([planned.address, planned.name, planned.sensitive_values], ['aws_s3_bucket.b', 'Logs', { bucket: true }]);
  assert.deepEqual(plan.resource_changes[0].change.after_unknown, { arn: true });
});
