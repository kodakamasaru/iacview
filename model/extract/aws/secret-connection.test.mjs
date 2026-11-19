// シークレットの値に入れて渡す接続先を、読む側の参照として辿る（公式の小売サンプルで見つかった形を小さくした手書きの入力）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../facts.mjs';
import { reference, toPlan } from '../iac/intermediate.mjs';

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
