import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../model/extract/iac/intermediate.mjs';

const secretFacts = (secretRefs) => extractFacts(toPlan({
  generatedFrom: 'test',
  resources: [
    { type: 'aws_db_instance', name: 'db', values: { identifier: 'db' } },
    { type: 'aws_iam_role', name: 'r', values: { name: 'r' } },
    { type: 'aws_secretsmanager_secret', name: 's', values: { name: 'db-conn' } },
    { type: 'aws_secretsmanager_secret_version', name: 'v', values: {}, expressions: { secret_id: reference('aws_secretsmanager_secret.s'), secret_string: { references: secretRefs } } },
    { type: 'aws_lambda_function', name: 'fn', values: { function_name: 'fn' }, expressions: { environment: [{ variables: { references: ['aws_secretsmanager_secret_version.v.arn', 'aws_secretsmanager_secret_version.v'] } }] } },
  ],
}));
const refsOfFn = (facts) => facts.relations.filter((r) => r.type === 'references' && r.from === 'aws_lambda_function.fn').map((r) => r.to).sort();

test('シークレットの値に接続先が書かれていれば、そのシークレットを読む側は接続先も参照している', () => {
  const facts = secretFacts(['aws_db_instance.db.address', 'aws_db_instance.db']);
  assert.deepEqual(refsOfFn(facts), ['aws_db_instance.db', 'aws_secretsmanager_secret.s']);
});

test('シークレットの値の参照も、直接の参照と同じくそろえる（ロールは参照にしない）', () => {
  assert.deepEqual(refsOfFn(secretFacts(['aws_iam_role.r.arn', 'aws_iam_role.r'])), ['aws_secretsmanager_secret.s']);
});

test('シークレットの ARN は名前のあとに - と 6 文字が付くので、6 文字の違う ARN も同じシークレット、名前の続く ARN は別のシークレット', () => {
  const grantsTo = (resource) => {
    const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: resource }] });
    const facts = extractFacts(toPlan({
      generatedFrom: 'test',
      resources: [
        { type: 'aws_iam_role', name: 'r', values: { name: 'r' } },
        { type: 'aws_secretsmanager_secret', name: 's', values: { name: 'app' } },
        { type: 'aws_iam_role_policy', name: 'p', values: { policy }, expressions: { role: reference('aws_iam_role.r') } },
      ],
    }));
    return facts.relations.filter((r) => r.type === 'grant').map((r) => r.to);
  };
  const arn = (suffix) => `arn:aws:secretsmanager:ap-northeast-1:111122223333:secret:${suffix}`;
  assert.deepEqual(grantsTo(arn('app-AbCdEf')), ['aws_secretsmanager_secret.s']);
  assert.deepEqual(grantsTo(arn('app-??????')), ['aws_secretsmanager_secret.s']);
  assert.deepEqual(grantsTo(arn('app-*')), ['aws_secretsmanager_secret.s']);
  assert.deepEqual(grantsTo(arn('app-db-AbCdEf')), [`external:${arn('app-db-AbCdEf')}`]);
});
