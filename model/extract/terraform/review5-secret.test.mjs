// PR #1 の 5 回目のレビューの指摘の回帰テスト: 名前で推定する機密、コード片の伏せ漏れ、ソースの読み取りの速度。
// fixtures/review/fix5-rest の tfe は実際の terraform plan で、env-pairs.yaml と noecho.yaml は手書きのテンプレート。ほかの入力はテストの中の手書き
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isSecretName, isSecretValue } from '../config.mjs';
import { extractFacts } from '../facts.mjs';
import { toPlan } from '../iac/intermediate.mjs';
import { readStack } from '../iac/load.mjs';
import { isSensitive } from '../iac/cloudformation/attributes.mjs';
import { maskNamedValues } from '../iac/cloudformation/template.mjs';
import { blockEnd, maskExpressions, maskSecrets, scanSource } from './source.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/review/fix5-rest/${name}`, import.meta.url));

function factsOf(plan, dir) {
  const { plan: read, sources, ...scanned } = readStack(plan, dir);
  return extractFacts(read, sources, scanned);
}

test('語: 現実に使われる名前を機密と読む', () => {
  for (const name of ['API_KEY', 'apiKey', 'api-key', 'X_API_KEY', 'APIKEY', 'DB_PASSWD', 'MYSQL_PWD', 'DB_PASS', 'DBPASS', 'PGPASSWORD', 'SECRET_KEY', 'CLIENT_SECRET', 'AUTH_TOKEN', 'PRIVATE_KEY', 'AWS_ACCESS_KEY', 'DATABASE_CONNECTION_STRING', 'SSH_PASSPHRASE', 'PRE_SHARED_KEY', 'secret_string', 'token_value']) {
    assert.ok(isSecretName(name), name);
  }
});

test('語: 機密の語を含んでも、値でない名前は機密と読まない', () => {
  for (const name of ['SECRET_ARN', 'TOKEN_TTL', 'API_KEY_SOURCE', 'PUBLIC_KEY', 'BYPASS', 'COMPASS', 'PWD', 'S3_KEY', 'PARTITION_KEY', 'KMS_KEY']) {
    assert.ok(!isSecretName(name), name);
  }
});

test('語尾が KEY だけの環境変数: 1 語の長い値は機密、場所や短い識別子は設定', () => {
  for (const value of ['sk_live_51H8abcDEF', 'LEAK-env-stripe', 'AIzaSyD-9tSrke72PouQMnMX']) assert.ok(isSecretValue('STRIPE_KEY', value), value);
  for (const [name, value] of [['S3_KEY', 'uploads/app.zip'], ['S3_KEY', 'lambda-package.zip'], ['PARTITION_KEY', 'tenant_id'], ['KMS_KEY', 'alias/app'], ['KMS_KEY', 'arn:aws:kms:ap-northeast-1:111111111111:key/x'], ['CACHE_KEY', 'v1'], ['BUCKET_KEY', '${var.prefix}-artifacts-bucket']]) {
    assert.ok(!isSecretValue(name, value), `${name}=${value}`);
  }
  // 小文字の属性はプロバイダのスキーマが決める
  assert.ok(!isSecretValue('hash_key', 'customer_email_address'));
});

test('入口が同じ語を使う: CloudFormation の属性も同じ規則で、ServiceToken は ARN なので除く', () => {
  for (const attr of ['api_key', 'password', 'client_secret', 'connection_string', 'auth_token']) assert.ok(isSensitive('x', attr), attr);
  assert.ok(!isSensitive('x', 'service_token'));
  assert.ok(!isSensitive('x', 'secret_arn'));
  assert.ok(!isSensitive('x', undefined));
});

test('手書き: 環境変数の組は、name と value の順によらず伏せる', () => {
  assert.equal(maskSecrets('{ value = "LEAK", name = "API_SECRET" }'), '{ value = "********", name = "API_SECRET" }');
  assert.equal(maskSecrets('{\n  value = "LEAK"\n  name  = "MYSQL_PASSWORD"\n}'), '{\n  value = "********"\n  name  = "MYSQL_PASSWORD"\n}');
  assert.equal(maskSecrets('[{ name = "A", value = "1" }, { value = "LEAK", name = "API_SECRET" }]'), '[{ name = "A", value = "1" }, { value = "********", name = "API_SECRET" }]');
});

test('手書き: 組の name が機密でなければ、隣の組の名前に引きずられない', () => {
  const code = '[{"name":"DB_PASSWORD","value":"LEAK"},{"name":"HOST","value":"h"}]';
  assert.equal(maskSecrets(`x = <<EOT\n${code}\nEOT`), 'x = <<EOT\n[{"name":"DB_PASSWORD","value":"********"},{"name":"HOST","value":"h"}]\nEOT');
});

test('手書き: ヒアドキュメント、エスケープ、補間の中の引用符、組み立てた値を伏せる', () => {
  assert.equal(maskSecrets('SECRET_KEY = <<EOT\nLEAK\nEOT\nA = "1"'), 'SECRET_KEY = "********"\nA = "1"');
  assert.equal(maskSecrets('DB_PASSWORD = "LEAK\\"TAIL"'), 'DB_PASSWORD = "********"');
  assert.equal(maskSecrets('DB_PASSWORD = "a-${lookup(var.m, "k")}-LEAK"'), 'DB_PASSWORD = "********"');
  assert.equal(maskSecrets('DB_PASSWORD = join("", ["LEAK-a", var.x, "LEAK-b"])'), 'DB_PASSWORD = join("********", ["********", var.x, "********"])');
});

test('手書き: 参照は値ではないので残す。1 語の直書きでなければ、語を含むだけの名前の式は変えない', () => {
  assert.equal(maskSecrets('password = var.db_password'), 'password = var.db_password');
  assert.equal(maskSecrets('secret_arn = aws_secretsmanager_secret.s.arn'), 'secret_arn = aws_secretsmanager_secret.s.arn');
  assert.equal(maskSecrets('secrets = [{ name = "DB", valueFrom = "arn:aws:ssm:x" }]'), 'secrets = [{ name = "DB", valueFrom = "arn:aws:ssm:x" }]');
});

test('手書き: コメントの中の直書きも伏せる。行末のコメントが付いても伏せる', () => {
  assert.equal(maskSecrets('# password = "LEAK"\nname = "x"'), '# password = "********"\nname = "x"');
  assert.equal(maskSecrets('secret_note = "LEAK" # memo\n'), 'secret_note = "********"\n');
});

test('手書き: sensitive の属性のあるコード片は、そばのコメントの前の値も残さない', () => {
  const code = 'resource "aws_ssm_parameter" "p" {\n  name  = "/p"\n  # value = "LEAK-comment"\n  value = "LEAK"\n}';
  const masked = maskExpressions(code, [['value']]);
  assert.ok(!masked.includes('LEAK'));
  assert.ok(masked.includes('name  = "/p"'));
  assert.equal(maskExpressions(code, []), code);
});

test('手書き: CloudFormation の { Name, Value } の組み立てた値は、断片も残さない。順も問わない', () => {
  const code = 'Environment:\n  - Name: MYSQL_PASSWORD\n    Value: !Join ["", [LEAK-a, LEAK-b]]\n  - Value: !Join ["", [LEAK-c]]\n    Name: API_SECRET\n  - Name: HOST\n    Value: !Join ["", [plain]]\n  - Name: DB_PASSWORD\n    Value: !Ref Param\n';
  const masked = maskNamedValues(code);
  assert.ok(!masked.includes('LEAK'));
  assert.ok(masked.includes('plain'));
  assert.ok(masked.includes('!Ref Param'));
});

for (const [name, plan, dir] of [
  ['実 plan の tfe', fixture('tfe/plan.json'), fixture('tfe')],
  ['手書きの CloudFormation の組', fixture('env-pairs.yaml')],
  ['手書きの CloudFormation の NoEcho と環境変数', fixture('noecho.yaml')],
]) {
  test(`${name}: 正本のどこにも値が残らない`, () => {
    assert.deepEqual(JSON.stringify(factsOf(plan, dir)).match(/LEAK[\w-]*/g), null);
  });
}

test('手書き: sensitive の値が "*" でも、別のリソースの "*" を読める。値は正本に残らない', () => {
  const resource = (type, name, values, extra = {}) => ({ type, name, values, expressions: {}, ...extra });
  const plan = toPlan({
    resources: [
      resource('aws_ssm_parameter', 's', { name: 's', value: '*' }, { sensitive: { value: true } }),
      resource('aws_ssm_parameter', 't', { name: 't', value: 'LEAK-other' }, { sensitive: { value: true } }),
      resource('aws_iam_role', 'r', { name: 'r' }),
      { ...resource('aws_iam_role_policy', 'p', { name: 'p' }, { unknown: { policy: true } }), expressions: { role: { references: ['aws_iam_role.r.id', 'aws_iam_role.r'] }, policy: { references: [] } } },
    ],
    generatedFrom: 'test',
  });
  const code = 'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({ Statement = [{ Effect = "Allow", Action = "s3:GetObject", Resource = "*", Sid = "LEAK-other" }] })\n}';
  const facts = extractFacts(plan, { 'aws_iam_role_policy.p': { file: 'main.tf', line: 1, code } });
  const grant = facts.relations.find((r) => r.type === 'grant' && r.from === 'aws_iam_role.r');
  assert.ok(grant, '権限が読めない');
  assert.equal(grant.detail.scope.targets, 'all');
  assert.ok(!JSON.stringify(facts).includes('LEAK-other'));
});

test('手書き: blockEnd は同じ配列の別の行からでも正しく、配列ごとに結果が変わらない', () => {
  const lines = ['a {', '}', 'b = [', '  1,', ']', 'c = "x"'];
  assert.deepEqual([0, 2, 5].map((start) => blockEnd(lines, start)), [1, 4, 5]);
  assert.equal(blockEnd(['a {', '  b'], 0), 1);
});

test('手書き: 1 ファイル 4000 ブロックの読み取りが、ファイルの大きさの 2 乗にならない', () => {
  const text = Array.from({ length: 4000 }, (_, i) => `resource "aws_s3_bucket" "b${i}" {\n  bucket = "b${i}"\n  tags = {\n    Name = "x"\n    Env  = "y"\n  }\n}\n`).join('\n');
  const start = performance.now();
  assert.equal(Object.keys(scanSource('main.tf', text)).length, 4000);
  assert.ok(performance.now() - start < 3000);
});
