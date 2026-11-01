// 信頼の相手: サービスだけでなく、アカウントと ID プロバイダも読む
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustedBy } from './iam.mjs';

const ctx = { index: new Map(), sources: {}, candidates: [] };
const role = (policy) => ({ address: 'aws_iam_role.r', values: { assume_role_policy: JSON.stringify(policy) }, expressions: {} });
const allow = (Principal) => ({ Statement: [{ Effect: 'Allow', Action: 'sts:AssumeRole', Principal }] });

test('アカウントの ARN を信頼の相手にする', () => {
  assert.deepEqual(trustedBy(role(allow({ AWS: ['arn:aws:iam::111122223333:root'] })), ctx.index, ctx), ['arn:aws:iam::111122223333:root']);
});

test('サービスと ID プロバイダも読み、* は相手にしない', () => {
  assert.deepEqual(trustedBy(role(allow({ Service: 'lambda.amazonaws.com', Federated: 'arn:aws:iam::111122223333:oidc-provider/token.example.com' })), ctx.index, ctx), ['lambda.amazonaws.com', 'arn:aws:iam::111122223333:oidc-provider/token.example.com']);
});
