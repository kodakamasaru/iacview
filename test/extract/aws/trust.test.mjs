import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { toPlan } from '../../../model/extract/iac/intermediate.mjs';

const allow = (Principal) => ({ Statement: [{ Effect: 'Allow', Action: 'sts:AssumeRole', Principal }] });
const trustedByOf = (policy) => {
  const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r', assume_role_policy: JSON.stringify(policy) } };
  return extractFacts(toPlan({ resources: [role], generatedFrom: 'test' }), {}).resources.find((r) => r.id === 'aws_iam_role.r').trustedBy;
};

test('アカウントの ARN を信頼の相手にする', () => {
  assert.deepEqual(trustedByOf(allow({ AWS: ['arn:aws:iam::111122223333:root'] })), ['arn:aws:iam::111122223333:root']);
});

test('サービスと ID プロバイダも信頼の相手にする', () => {
  assert.deepEqual(trustedByOf(allow({ Service: 'lambda.amazonaws.com', Federated: 'arn:aws:iam::111122223333:oidc-provider/token.example.com' })).sort(), ['arn:aws:iam::111122223333:oidc-provider/token.example.com', 'lambda.amazonaws.com']);
});
