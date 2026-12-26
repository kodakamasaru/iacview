import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../../iac/intermediate.mjs';
import { readStack } from '../../../../iac/load.mjs';
import { planPositions } from '../../../../test/support/unread/plan-positions.mjs';
import { checkAll, summaryOf, weakened } from '../../../../test/support/unread/unread-invariant.mjs';
import { constant, factsOf as factsOfInput, planDocument } from '../../../../test/support/inputs/input.mjs';

const dir = fileURLToPath(new URL('../../../../test/fixtures/review/fix5-policy/tf/', import.meta.url));
const doc = () => JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8'));

const factsOf = (plan, source) => factsOfInput(planDocument(plan), { dir: source });

const exposure = (facts, id) => facts.resources.find((r) => r.id === id)?.exposure;
const grants = (facts, role) => facts.relations.filter((r) => r.type === 'grant' && r.from === role).map((r) => `${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();

const SOURCES = [['ソース付き', dir], ['ソースなし', undefined]];

for (const [label, source] of SOURCES) {
  test(`実 plan（${label}）: 確定した値が、式の別の枝の文書より優先する`, () => {
    const facts = factsOf(doc(), source);
    for (const name of ['plain', 'cond', 'coalesce', 'cond_pending']) assert.equal(exposure(facts, `aws_s3_bucket.${name}`), 'public', name);
    assert.deepEqual(grants(facts, 'aws_iam_role.cond'), ['any:* all/all']);
  });

  test(`実 plan（${label}）: 読めない項が残る文は、読めた文だけに弱めない`, () => {
    const facts = factsOf(doc(), source);
    for (const name of ['concat_local', 'concat_var', 'element', 'compact', 'distinct']) assert.equal(exposure(facts, `aws_s3_bucket.${name}`), 'unknown', name);
    assert.ok(grants(facts, 'aws_iam_role.concat').includes('any:* unknown/unknown'));
  });

  test(`実 plan（${label}）: 文字列の名前で付けたポリシーの公開が消えない`, () => {
    assert.equal(exposure(factsOf(doc(), source), 'aws_ecr_repository.named'), 'public');
  });
}

test('実 plan（ソース付き）: モジュールの文書に混ざった、呼び出し側の JSON を読む', () => {
  const facts = factsOf(doc(), dir);
  assert.equal(exposure(facts, 'module.mixed.aws_s3_bucket.this'), 'public');
  assert.equal(exposure(facts, 'module.mixed_var.aws_s3_bucket.this'), 'unknown');
  assert.equal(exposure(facts, 'module.deny_only.aws_s3_bucket.this'), undefined);
  assert.equal(exposure(facts, 'aws_s3_bucket.written'), undefined);
  assert.deepEqual(grants(facts, 'aws_iam_role.nested'), ['aws_s3_bucket.data listed/all', 'external:arn:aws:s3:::fix5-unused/* pattern/listed']);
});

test('実 plan（ソースなし）: 文書に混ざった読めない項は、unknown に残す', () => {
  const facts = factsOf(doc());
  for (const id of ['module.mixed.aws_s3_bucket.this', 'module.mixed_var.aws_s3_bucket.this']) assert.equal(exposure(facts, id), 'unknown', id);
  assert.deepEqual(grants(facts, 'aws_iam_role.nested'), ['aws_s3_bucket.data listed/unknown', 'external:arn:aws:s3:::fix5-unused/* pattern/listed']);
});

test('実 plan: ソースを渡しても、渡さないより弱まらない', () => {
  const allRead = ['aws_s3_bucket.written', 'module.deny_only.aws_s3_bucket.this'];
  const plan = doc();
  assert.deepEqual(weakened(summaryOf(factsOf(plan)), factsOf(plan, dir), { targets: true }).filter((found) => !allRead.some((id) => found.startsWith(`${id}:`))), []);
});

const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const REFERENCES = ['aws_s3_bucket.b.arn', 'aws_s3_bucket.b', 'aws_iam_role.r.arn', 'var.x', 'local.x'];
const owned = (type, owner) => ({ type, name: 'p', unknown: { policy: true }, expressions: { policy: { references: REFERENCES }, ...owner } });
const bucketPolicy = () => owned('aws_s3_bucket_policy', { bucket: reference('aws_s3_bucket.b') });
const rolePolicy = () => owned('aws_iam_role_policy', { role: reference('aws_iam_role.r') });
const planOf = (...resources) => toPlan({ resources, generatedFrom: 'test' });
const known = (statement) => ({ type: 'aws_s3_bucket_policy', name: 'p', values: { policy: JSON.stringify({ Statement: statement }) }, expressions: { bucket: reference('aws_s3_bucket.b') } });

const ROLE_STATEMENT = '{\n  Effect = "Allow"\n  Principal = { AWS = aws_iam_role.r.arn }\n  Action = "s3:PutObject"\n  Resource = aws_s3_bucket.b.arn\n}';
const WRITINGS = [
  `concat(local.x, [${ROLE_STATEMENT}])`,
  `concat([${ROLE_STATEMENT}], var.x)`,
  `[local.x, ${ROLE_STATEMENT}]`,
  `[${ROLE_STATEMENT}, var.x]`,
  'var.x',
  'local.x.Statement',
  'jsondecode(file("x.json")).Statement',
  `flatten([[${ROLE_STATEMENT}], var.x])`,
  `[for s in var.x : ${ROLE_STATEMENT}]`,
  `merge({ a = ${ROLE_STATEMENT} }, var.x)`,
];
const POLICIES = [
  ...WRITINGS.map((statements) => `jsonencode({\n  Version = "2012-10-17"\n  Statement = ${statements}\n})`),
  'templatefile("x.tpl", { arn = aws_s3_bucket.b.arn })',
  'file("x.json")',
  'local.x',
  'var.x',
  `jsonencode(merge(var.x, { Statement = [${ROLE_STATEMENT}] }))`,
  '<<EOF\n{"Statement": [%{ for s in var.x }${s},%{ endfor }{"Effect": "Allow", "Principal": {"AWS": "${aws_iam_role.r.arn}"}, "Action": "s3:PutObject", "Resource": "${aws_s3_bucket.b.arn}"}]}\nEOF',
];
const sourceOf = (address, policy) => ({ [address]: { code: `resource "x" "p" {\n  policy = ${policy}\n}` } });

test('手書き: 確定した JSON の公開は、どの書き方でも弱まらず、ソースの有無でも弱まらない', () => {
  const plain = extractFacts(planOf(bucket, known([{ Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: '*' }])));
  assert.equal(exposure(plain, 'aws_s3_bucket.b'), 'public');
  const none = extractFacts(planOf(bucket, role, bucketPolicy()));
  for (const policy of POLICIES) {
    const facts = extractFacts(planOf(bucket, role, bucketPolicy()), sourceOf('aws_s3_bucket_policy.p', policy));
    assert.deepEqual(weakened(summaryOf(plain), facts), [], policy);
    assert.deepEqual(weakened(summaryOf(none), facts), [], policy);
  }
});

test('手書き: 確定した JSON の全権限は、どの書き方でも対象か操作が unknown の権限に残る', () => {
  const none = extractFacts(planOf(bucket, role, rolePolicy()));
  for (const policy of POLICIES) {
    const facts = extractFacts(planOf(bucket, role, rolePolicy()), sourceOf('aws_iam_role_policy.p', policy));
    assert.ok(grants(facts, 'aws_iam_role.r').some((grant) => grant.startsWith('any:* unknown/')), policy);
    assert.deepEqual(weakened(summaryOf(none), facts), [], policy);
  }
});

test('手書き: すべて書かれた文には読めない文を足さない', () => {
  const stated = (code) => extractFacts(planOf(bucket, role, bucketPolicy()), sourceOf('aws_s3_bucket_policy.p', code));
  for (const statements of [`[${ROLE_STATEMENT}]`, `concat([${ROLE_STATEMENT}], [${ROLE_STATEMENT}])`]) {
    assert.equal(exposure(stated(`jsonencode({\n  Version = "2012-10-17"\n  Id = "x"\n  Statement = ${statements}\n})`), 'aws_s3_bucket.b'), undefined, statements);
  }
  const heredoc = '<<-POLICY\n  {"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": {"AWS": "${aws_iam_role.r.arn}"}, "Action": "s3:PutObject", "Resource": "${aws_s3_bucket.b.arn}"}]}\n  POLICY';
  assert.equal(exposure(stated(heredoc), 'aws_s3_bucket.b'), undefined);
});

test('手書き: 文の属性を 1 つずつ読めない式にしても、誰に許可したかは決めつけず、権限も消えない', () => {
  const lines = ROLE_STATEMENT.split('\n').slice(1, -1);
  for (const [i, line] of lines.entries()) {
    for (const term of ['var.x', 'local.x', 'concat(var.x, [])', '"${var.x}"', 'var.x ? "*" : "y"']) {
      const body = lines.map((text, j) => (j === i ? `${line.split('=')[0]}= ${term}` : text)).join('\n');
      const policy = `jsonencode({\n  Statement = [{\n${body}\n}]\n})`;
      const facts = extractFacts(planOf(bucket, role, bucketPolicy(), rolePolicy()), { ...sourceOf('aws_s3_bucket_policy.p', policy), ...sourceOf('aws_iam_role_policy.p', policy) });
      if (/Effect|Principal/.test(line)) assert.equal(exposure(facts, 'aws_s3_bucket.b'), 'unknown', body);
      assert.ok(grants(facts, 'aws_iam_role.r').length > 0, body);
    }
  }
});

const grantsOfResource = (body) => grants(extractFacts(planOf(bucket, role, rolePolicy()), sourceOf('aws_iam_role_policy.p', `jsonencode({\n  Statement = [{\n    ${body}\n  }]\n})`)), 'aws_iam_role.r');

test('手書き: Resource の読めない項は対象 unknown に残し、ARN の頭の補間は読めないとしない', () => {
  assert.deepEqual(grantsOfResource('Action = "s3:GetObject"\n    Resource = "arn:aws:s3:::${var.x}/*"'), ['any:* unknown/listed']);
  assert.deepEqual(grantsOfResource('Action = "s3:GetObject"\n    Resource = [aws_s3_bucket.b.arn, var.x]'), ['any:* unknown/listed', 'aws_s3_bucket.b listed/listed']);
  assert.deepEqual(grantsOfResource('Action = "s3:GetObject"\n    Resource = aws_s3_bucket.b.arn'), ['aws_s3_bucket.b listed/listed']);
  assert.deepEqual(grantsOfResource('Action = "logs:PutLogEvents"\n    Resource = "arn:aws:logs:${var.x}:${local.x}:log-group:app"'), ['external:arn:aws:logs:${var.x}:${local.x}:log-group:app listed/listed']);
});

test('手書き: Resource は Action より前にも、リストにも書ける', () => {
  assert.deepEqual(grantsOfResource('Resource = aws_s3_bucket.b.arn\n    Action = "s3:GetObject"'), ['aws_s3_bucket.b listed/listed']);
  assert.deepEqual(grantsOfResource('Resource = ["*"]\n    Action = "s3:GetObject"'), ['any:* all/listed']);
});

test('手書き（inline_policy のブロックごと）: 2 つ目のブロックの読めない項も残す', () => {
  const code = 'resource "aws_iam_role" "r" {\n  inline_policy {\n    policy = jsonencode({\n      Statement = [{\n        Action = "s3:GetObject"\n        Resource = aws_s3_bucket.b.arn\n      }]\n    })\n  }\n  inline_policy {\n    policy = var.x\n  }\n}';
  const expressions = { inline_policy: [{ policy: reference('aws_s3_bucket.b.arn') }, { policy: reference('var.x') }] };
  const inline = { ...role, values: { name: 'r', inline_policy: [{ policy: null }, { policy: null }] }, unknown: { inline_policy: [{ policy: true }, { policy: true }] }, expressions };
  assert.deepEqual(grants(extractFacts(planOf(bucket, inline), { 'aws_iam_role.r': { code } }), 'aws_iam_role.r'), ['any:* unknown/unknown', 'aws_s3_bucket.b listed/listed']);
});

const OPEN_POLICY = JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: '*', Action: '*', Resource: '*' }] });
const CLOSED_POLICY = JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::1:root' }, Action: '*', Resource: '*' }] });
const fixedDocument = { type: 'aws_iam_policy_document', name: 'd', mode: 'data', values: { json: CLOSED_POLICY } };

test('手書き: 値が文書と同じなら文書を読み、違えば値だけを読む', () => {
  const stateOf = (policy) => {
    const attached = { type: 'aws_s3_bucket_policy', name: 'p', values: { policy }, expressions: { bucket: reference('aws_s3_bucket.b'), policy: reference('var.x', 'data.aws_iam_policy_document.d.json') } };
    return exposure(extractFacts(planOf(bucket, fixedDocument, attached)), 'aws_s3_bucket.b');
  };
  assert.equal(stateOf(OPEN_POLICY), 'public');
  assert.equal(stateOf(CLOSED_POLICY), undefined);
  assert.equal(stateOf(null), undefined);
});

const OWN_TYPES = [['aws_sns_topic', { name: 't' }], ['aws_sqs_queue', { name: 'q' }], ['aws_s3_bucket', { bucket: 'x' }], ['aws_kms_key', {}], ['aws_secretsmanager_secret', { name: 's' }]];

test('手書き（適用済み）: 書かなかった policy の値は読まず、書いた policy は読む', () => {
  for (const [type, values] of OWN_TYPES) {
    const stateOf = (expressions) => exposure(extractFacts(planOf({ type, name: 'x', values: { ...values, policy: OPEN_POLICY }, expressions })), `${type}.x`);
    assert.equal(stateOf(undefined), undefined, type);
    assert.equal(stateOf({ policy: constant(OPEN_POLICY) }), 'public', type);
  }
});

test('手書きの Pulumi の状態: 入力に無い policy の出力は読まず、入力の policy は読む', () => {
  const work = mkdtempSync(join(tmpdir(), 'iacview-policy-'));
  try {
    const path = join(work, 'state.json');
    const provider = { urn: 'urn:pulumi:d::p::pulumi:providers:aws::default', type: 'pulumi:providers:aws', custom: true, id: 'x', inputs: { region: 'us-east-1' }, outputs: {} };
    const topic = (inputs) => ({ urn: 'urn:pulumi:d::p::aws:sns/topic:Topic::t', type: 'aws:sns/topic:Topic', custom: true, id: 'arn:aws:sns:us-east-1:1:t', inputs, outputs: { ...inputs, policy: OPEN_POLICY } });
    const stateOf = (inputs) => {
      writeFileSync(path, JSON.stringify({ version: 3, deployment: { manifest: { version: '3' }, resources: [provider, topic(inputs)] } }));
      const { plan, sources, ...rest } = readStack(path);
      return extractFacts(plan, sources, rest).resources.find((r) => r.type === 'aws_sns_topic').exposure;
    };
    assert.equal(stateOf({ name: 't' }), undefined);
    assert.equal(stateOf({ name: 't', policy: OPEN_POLICY }), 'public');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

const ATTACHED = [
  ['aws_ecr_repository', { name: 'repo', id: 'repo' }, 'aws_ecr_repository_policy', 'repository', 'repo'],
  ['aws_kms_key', { id: '1234abcd-12ab-34cd-56ef-1234567890ab', arn: 'arn:aws:kms:us-east-1:1:key/1234abcd-12ab-34cd-56ef-1234567890ab' }, 'aws_kms_key_policy', 'key_id', '1234abcd-12ab-34cd-56ef-1234567890ab'],
  ['aws_kms_key', { id: '1234abcd-12ab-34cd-56ef-1234567890ab', arn: 'arn:aws:kms:us-east-1:1:key/1234abcd-12ab-34cd-56ef-1234567890ab' }, 'aws_kms_key_policy', 'key_id', 'arn:aws:kms:us-east-1:1:key/1234abcd-12ab-34cd-56ef-1234567890ab'],
  ['aws_secretsmanager_secret', { name: 'sec', arn: 'arn:aws:secretsmanager:us-east-1:1:secret:sec-AbCdEf' }, 'aws_secretsmanager_secret_policy', 'secret_arn', 'arn:aws:secretsmanager:us-east-1:1:secret:sec-AbCdEf'],
];

test('手書き（適用済み）: 付け先を文字列で書いても、参照と同じ公開になる', () => {
  for (const [type, values, policyType, attr, text] of ATTACHED) {
    const target = { type, name: 'x', values };
    const literal = { type: policyType, name: 'p', values: { [attr]: text, policy: OPEN_POLICY }, expressions: { [attr]: constant(text), policy: constant(OPEN_POLICY) } };
    const referenced = { ...literal, expressions: { [attr]: reference(`${type}.x.id`), policy: constant(OPEN_POLICY) } };
    assert.equal(exposure(extractFacts(planOf(target, referenced)), `${type}.x`), 'public', `${policyType} 参照`);
    assert.equal(exposure(extractFacts(planOf(target, literal)), `${type}.x`), 'public', `${policyType} ${text}`);
  }
});

test('手書き: 文字列の付け先に合うリソースが無ければ、名前の読めないリソースだけが unknown', () => {
  const attached = { type: 'aws_ecr_repository_policy', name: 'p', values: { repository: 'repo', policy: CLOSED_POLICY }, expressions: { repository: constant('repo'), policy: constant(CLOSED_POLICY) } };
  const facts = extractFacts(planOf({ type: 'aws_ecr_repository', name: 'x', values: {}, unknown: { name: true }, expressions: { name: { references: [] } } }, { type: 'aws_ecr_repository', name: 'y', values: { name: 'other' } }, attached));
  assert.equal(exposure(facts, 'aws_ecr_repository.x'), 'unknown');
  assert.equal(exposure(facts, 'aws_ecr_repository.y'), undefined);
});

for (const [label, source] of SOURCES) {
  test(`実 plan（${label}）の全位置を未確定にしても、落ちず、公開も対象ごとの権限も弱まらない`, () => {
    const plan = doc();
    const { count, problems } = checkAll(factsOf(plan, source), planPositions(plan, 'after_unknown', (broken) => factsOf(broken, source)), { targets: true });
    assert.ok(count > 100);
    assert.deepEqual(problems, []);
  });
}

test('手書き: 条件式の片方の * は、必ず入るとは言えないので全対象・誰でもにしない', () => {
  assert.deepEqual(grantsOfResource('Action = "s3:GetObject"\n    Resource = var.x ? "*" : aws_s3_bucket.b.arn'), ['any:* unknown/listed', 'aws_s3_bucket.b listed/listed']);
  assert.deepEqual(grantsOfResource('Action = "s3:GetObject"\n    Resource = "*"'), ['any:* all/listed']);
  assert.equal(exposure(bucketPolicyWithPrincipal('var.x ? "*" : "arn:aws:iam::111122223333:root"'), 'aws_s3_bucket.b'), 'unknown');
  assert.equal(exposure(bucketPolicyWithPrincipal('"*"'), 'aws_s3_bucket.b'), 'public');
});

test('手書き: 文字列の途中の補間は ARN のままなので読める主体、文字列全体の補間は読めない主体', () => {
  assert.equal(exposure(bucketPolicyWithPrincipal('"arn:aws:iam::${var.x}:root"'), 'aws_s3_bucket.b'), undefined);
  assert.equal(exposure(bucketPolicyWithPrincipal('"${var.x}"'), 'aws_s3_bucket.b'), 'unknown');
});

function bucketPolicyWithPrincipal(principal) {
  const policy = `jsonencode({\n  Statement = [{\n    Effect = "Allow"\n    Principal = { AWS = ${principal} }\n    Action = "s3:GetObject"\n    Resource = aws_s3_bucket.b.arn\n  }]\n})`;
  return extractFacts(planOf(bucket, bucketPolicy()), sourceOf('aws_s3_bucket_policy.p', policy));
}
