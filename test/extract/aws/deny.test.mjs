import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../model/extract/iac/intermediate.mjs';

const bucket = (name, id) => ({ type: 'aws_s3_bucket', name, values: { bucket: id } });
const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const rolePolicy = (statements) => ({ type: 'aws_iam_role_policy', name: 'p', values: { policy: JSON.stringify({ Statement: statements }) }, expressions: { role: reference('aws_iam_role.r') } });
const allow = (Action, Resource = '*') => ({ Effect: 'Allow', Action, Resource });
const deny = (extra) => ({ Effect: 'Deny', Resource: '*', ...extra });
const factsOf = (resources, sources = {}) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), sources);
const deniedGrants = (facts) => facts.relations.filter((r) => r.type === 'grant' && r.detail.denies?.length).map((r) => r.to).sort();
const denied = (statements) => deniedGrants(factsOf([role, rolePolicy(statements)])).length > 0;

test('操作が重なる Deny だけが許可に添えられる', () => {
  assert.ok(denied([allow('s3:*'), deny({ Action: 's3:DeleteObject' })]));
  assert.ok(denied([allow('s3:GetObject'), deny({ Action: 's3:*' })]));
  assert.ok(!denied([allow('s3:GetObject'), deny({ Action: 's3:Delete*' })]));
  assert.ok(denied([allow('s3:Delete*'), deny({ Action: 's3:*Object' })]), '両方がワイルドカードならサービスで比べる');
  assert.ok(denied([allow('s3:GetObject'), deny({ Action: 's3:Get?bject' })]));
});

test('NotAction の Deny は、除く操作に含まれない操作の許可に添えられる', () => {
  assert.ok(denied([allow('*'), deny({ NotAction: 'iam:ChangePassword' })]));
  assert.ok(denied([allow('s3:*'), deny({ NotAction: 's3:GetObject' })]));
  assert.ok(!denied([allow('s3:GetObject'), deny({ NotAction: 's3:*' })]));
});

test('対象の違う Deny は添えない。全リソースの許可と定義済みの権限には添える', () => {
  const attachment = { type: 'aws_iam_role_policy_attachment', name: 'a', values: { policy_arn: 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess' }, expressions: { role: reference('aws_iam_role.r') } };
  const statements = [allow('s3:GetObject', 'arn:aws:s3:::a'), allow('s3:GetObject', 'arn:aws:s3:::b'), allow('s3:GetObject'), deny({ Action: 's3:*', Resource: 'arn:aws:s3:::a' })];
  const facts = factsOf([bucket('a', 'a'), bucket('b', 'b'), role, rolePolicy(statements), attachment]);
  assert.deepEqual(deniedGrants(facts), ['any:*', 'aws_s3_bucket.a', 'preset:AmazonS3ReadOnlyAccess']);
});

test('内容の読めない Deny は、どの許可にも添えられ、読めないことを残す', () => {
  const unknownPolicy = { type: 'aws_iam_role_policy', name: 'd', unknown: { policy: true }, expressions: { role: reference('aws_iam_role.r'), policy: reference('var.policy') } };
  const code = 'resource "aws_iam_role_policy" "d" {\n  policy = jsonencode({\n    Statement = [{\n      Effect = "Deny"\n      Action = var.actions\n    }]\n  })\n}';
  const facts = factsOf([role, rolePolicy([allow('s3:GetObject')]), unknownPolicy], { 'aws_iam_role_policy.d': { code } });
  const grant = facts.relations.find((r) => r.type === 'grant' && r.to === 'any:*');
  assert.equal(grant.detail.denies.length, 1);
  assert.equal(grant.detail.denies[0].unread, true);
});

test('グループの Deny はメンバーの許可に添える', () => {
  const user = { type: 'aws_iam_user', name: 'u', values: { name: 'u' } };
  const group = { type: 'aws_iam_group', name: 'g', values: { name: 'g' } };
  const userPolicy = { type: 'aws_iam_user_policy', name: 'p', values: { policy: JSON.stringify({ Statement: [allow('s3:GetObject', 'arn:aws:s3:::a')] }) }, expressions: { user: reference('aws_iam_user.u') } };
  const groupPolicy = { type: 'aws_iam_group_policy', name: 'p', values: { policy: JSON.stringify({ Statement: [deny({ Action: 's3:*' })] }) }, expressions: { group: reference('aws_iam_group.g') } };
  const membership = { type: 'aws_iam_user_group_membership', name: 'm', values: {}, expressions: { user: reference('aws_iam_user.u'), groups: reference('aws_iam_group.g') } };
  assert.deepEqual(deniedGrants(factsOf([bucket('a', 'a'), user, group, userPolicy, groupPolicy])), []);
  assert.deepEqual(deniedGrants(factsOf([bucket('a', 'a'), user, group, userPolicy, groupPolicy, membership])), ['aws_s3_bucket.a']);
});

test('リソースの Deny はそのリソースへの許可にだけ添える', () => {
  const bucketPolicy = { type: 'aws_s3_bucket_policy', name: 'p', values: { policy: JSON.stringify({ Statement: [{ ...deny({ Action: 's3:*', Resource: 'arn:aws:s3:::a/*' }), Principal: '*' }] }) }, expressions: { bucket: reference('aws_s3_bucket.a') } };
  const facts = factsOf([bucket('a', 'a'), bucket('b', 'b'), role, rolePolicy([allow('s3:GetObject', 'arn:aws:s3:::a'), allow('s3:GetObject', 'arn:aws:s3:::b'), allow('s3:GetObject')]), bucketPolicy]);
  assert.deepEqual(deniedGrants(facts), ['aws_s3_bucket.a']);
});
