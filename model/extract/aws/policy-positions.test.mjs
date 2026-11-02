// AWS のポリシーの読み方の回帰と、機械的な試験。入力は実際の terraform plan（model/fixtures/review/fix4-policy/ の tf1、tf2）と、そのソース。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { toPlan, reference } from '../iac/intermediate.mjs';
import { terraform } from '../iac/terraform.mjs';
import { planPositions } from '../iac/plan-positions.mjs';
import { checkAll } from '../iac/unread-invariant.mjs';

const dirOf = (name) => fileURLToPath(new URL(`../../fixtures/review/fix4-policy/${name}`, import.meta.url));
const docOf = (name) => JSON.parse(readFileSync(`${dirOf(name)}/plan.json`, 'utf8'));

/** @param {object} doc plan @param {string} [dir] ソースのディレクトリ。無ければ plan だけで読む */
function factsOf(doc, dir) {
  const { plan, sources, ...rest } = terraform.read({ doc, dir });
  return extractFacts(plan, sources, rest);
}

const exposure = (facts, id) => facts.resources.find((r) => r.id === id)?.exposure;
const grants = (facts, role) => facts.relations.filter((r) => r.type === 'grant' && r.from === role).map((r) => `${r.to} ${r.detail.scope.targets}/${r.detail.scope.actions}`).sort();

for (const [label, dir] of [['ソースなし', undefined], ['ソース付き', dirOf('tf1')]]) {
  test(`実 plan tf1（${label}）: 未確定の文書は plan の statement から読む`, () => {
    const facts = factsOf(docOf('tf1'), dir);
    assert.equal(exposure(facts, 'aws_s3_bucket.a'), 'public');
    assert.equal(exposure(facts, 'aws_s3_bucket.b'), 'public');
  });

  test(`実 plan tf1（${label}）: Principal = var.x は無しに弱まらない`, () => {
    assert.equal(exposure(factsOf(docOf('tf1'), dir), 'aws_s3_bucket.c'), 'unknown');
  });
}

test('実 plan tf1（ソース付き）: Deny の Principal = "*" とロールへの Allow は公開にしない', () => {
  assert.equal(exposure(factsOf(docOf('tf1'), dirOf('tf1')), 'aws_s3_bucket.d'), undefined);
});

for (const [label, dir] of [['ソースなし', undefined], ['ソース付き', dirOf('tf2')]]) {
  test(`実 plan tf2（${label}）: 未確定の文書の権限を読み、dynamic の読めない対象は any:* に残す`, () => {
    const facts = factsOf(docOf('tf2'), dir);
    assert.deepEqual(grants(facts, 'aws_iam_role.r1'), ['aws_s3_bucket.t listed/all']);
    assert.deepEqual(grants(facts, 'aws_iam_role.r2'), ['any:* unknown/all']);
    assert.deepEqual(grants(facts, 'aws_iam_role.r3'), ['any:* all/all']);
    assert.deepEqual(grants(facts, 'aws_iam_role.r4'), ['aws_s3_bucket.t listed/listed']);
  });

  test(`実 plan tf2（${label}）: ACL の grant、KMS、シークレット、ECR の公開を読む`, () => {
    const facts = factsOf(docOf('tf2'), dir);
    for (const id of ['aws_s3_bucket.acl', 'aws_kms_key.k', 'aws_secretsmanager_secret.s', 'aws_ecr_repository.e']) assert.equal(exposure(facts, id), 'public', id);
  });
}

/** 手書きのソース付きの未確定の JSON */
const bucket = { type: 'aws_s3_bucket', name: 'b', values: { bucket: 'data' } };
const role = { type: 'aws_iam_role', name: 'r', values: { name: 'r' } };
const unknownPolicy = { type: 'aws_s3_bucket_policy', name: 'p', unknown: { policy: true }, expressions: { policy: { references: ['aws_s3_bucket.b.arn', 'aws_iam_role.r.arn', 'var.x'] }, bucket: reference('aws_s3_bucket.b') } };
const code = (...statements) => ({ code: `resource "x" "p" {\n  policy = jsonencode({\n    Statement = [${statements.map((st) => `{\n      ${st}\n    }`).join(', ')}]\n  })\n}` });
const exposureOfCode = (...statements) => exposure(extractFacts(toPlan({ resources: [bucket, role, unknownPolicy], generatedFrom: 'test' }), { 'aws_s3_bucket_policy.p': code(...statements) }), 'aws_s3_bucket.b');
const allow = (principal) => `Effect = "Allow"\n      Principal = ${principal}\n      Action = "s3:GetObject"\n      Resource = aws_s3_bucket.b.arn`;

test('手書きのソース: Principal の値がリテラルでも plan の参照でもなければ読めない', () => {
  for (const principal of ['var.x', '{ AWS = var.arns }', '{ AWS = [var.arn] }', 'local.p', '{ AWS = concat(var.a, var.b) }', '"${var.x}"', 'var.open ? "*" : "x"', '{ AWS = module.m.arn }']) {
    assert.equal(exposureOfCode(allow(principal)), 'unknown', principal);
  }
});

test('手書きのソース: Principal の値が読めれば、公開かどうかが決まる', () => {
  for (const principal of ['"*"', '{ AWS = "*" }', '{ AWS = ["arn:aws:iam::1:root", "*"] }', '{ AWS = ["*", var.x] }']) assert.equal(exposureOfCode(allow(principal)), 'public', principal);
  for (const principal of ['{ Service = "s3.amazonaws.com" }', '{ AWS = aws_iam_role.r.arn }', '{ AWS = [aws_iam_role.r[0].arn] }', '{ AWS = "arn:aws:iam::${var.account}:root" }']) {
    assert.equal(exposureOfCode(allow(principal)), undefined, principal);
  }
});

test('手書きのソース: 文ごとに読む。Deny の * は数えず、Allow の * は公開のまま', () => {
  const tls = 'Effect = "Deny"\n      Principal = "*"\n      Action = "s3:*"\n      Resource = aws_s3_bucket.b.arn';
  assert.equal(exposureOfCode(tls, allow('{ AWS = aws_iam_role.r.arn }')), undefined);
  assert.equal(exposureOfCode(tls, allow('"*"')), 'public');
  assert.equal(exposureOfCode(allow('"*"'), allow('{ AWS = aws_iam_role.r.arn }')), 'public');
  assert.equal(exposureOfCode(tls, allow('var.x')), 'unknown');
  assert.equal(exposureOfCode('Effect = var.effect\n      Principal = "*"\n      Action = "s3:*"\n      Resource = aws_s3_bucket.b.arn'), 'unknown');
});

test('手書きのソース: JSON のヒアドキュメントでも文ごとに読む', () => {
  const deny = '"Effect": "Deny",\n"Principal": "*",\n"Action": "s3:*",\n"Resource": "*"';
  assert.equal(exposureOfCode(deny, '"Effect": "Allow",\n"Principal": {"AWS": "arn:aws:iam::1:root"},\n"Action": "s3:GetObject",\n"Resource": "*"'), undefined);
  assert.equal(exposureOfCode(deny, '"Effect": "Allow",\n"Principal": {"AWS": "*"},\n"Action": "s3:GetObject",\n"Resource": "*"'), 'public');
});

/** 手書きの plan の値。未確定の文書 */
const pendingDocument = (values, unknown, expressions = {}) => ({ type: 'aws_iam_policy_document', name: 'd', mode: 'data', values, unknown: { json: true, ...unknown }, expressions });
const usesDocument = (type, owner) => ({ type, name: 'p', unknown: { policy: true }, expressions: { policy: reference('data.aws_iam_policy_document.d.json'), ...owner } });
const documentExposure = (document) => exposure(extractFacts(toPlan({ resources: [bucket, document, usesDocument('aws_s3_bucket_policy', { bucket: reference('aws_s3_bucket.b') })], generatedFrom: 'test' })), 'aws_s3_bucket.b');
const documentGrants = (document) => grants(extractFacts(toPlan({ resources: [bucket, role, document, usesDocument('aws_iam_role_policy', { role: reference('aws_iam_role.r') })], generatedFrom: 'test' })), 'aws_iam_role.r');
const statement = (extra) => ({ actions: ['s3:GetObject'], principals: [{ type: 'AWS', identifiers: ['*'] }], ...extra });

test('手書きの plan（未確定の文書）: 文の値を読み、読めないところは読めないと残す', () => {
  assert.equal(documentExposure(pendingDocument({ statement: [statement({})] })), 'public');
  assert.equal(documentExposure(pendingDocument({ statement: [statement({ effect: 'Deny' })] })), undefined);
  assert.equal(documentExposure(pendingDocument({ statement: [statement({ principals: [{ type: 'AWS', identifiers: [null] }] })] }, { statement: [{ principals: [{ identifiers: [true] }] }] })), 'unknown');
  assert.equal(documentExposure(pendingDocument({ statement: [statement({ effect: null })] }, { statement: [{ effect: true }] })), 'unknown');
  assert.equal(documentExposure(pendingDocument({}, { statement: true })), 'unknown');
  assert.equal(documentExposure(pendingDocument({ statement: [null] }, { statement: [true] })), 'unknown');
  assert.equal(documentExposure(pendingDocument({ source_policy_documents: null }, { source_policy_documents: true })), 'unknown');
});

test('手書きの plan（未確定の文書）: 主体がリソースの属性なら、未確定でも誰でもにならない', () => {
  const values = { statement: [statement({ principals: [{ type: 'AWS', identifiers: [null] }] })] };
  const expressions = { statement: [{ actions: { constant_value: ['s3:GetObject'] }, principals: [{ type: { constant_value: 'AWS' }, identifiers: reference('aws_iam_role.r.arn') }] }] };
  const facts = extractFacts(toPlan({ resources: [bucket, role, pendingDocument(values, { statement: [{ principals: [{ identifiers: [true] }] }] }, expressions), usesDocument('aws_s3_bucket_policy', { bucket: reference('aws_s3_bucket.b') })], generatedFrom: 'test' }));
  assert.equal(exposure(facts, 'aws_s3_bucket.b'), undefined);
});

test('手書きの plan（未確定の文書）: 読めない操作と対象は、権限を消さない', () => {
  assert.deepEqual(documentGrants(pendingDocument({ statement: [{ actions: ['s3:*'], resources: [null] }] }, { statement: [{ resources: [true] }] })), ['any:* unknown/all']);
  assert.deepEqual(documentGrants(pendingDocument({ statement: [{ actions: [null], resources: ['*'] }] }, { statement: [{ actions: [true] }] })), ['any:* all/unknown']);
  assert.deepEqual(documentGrants(pendingDocument({}, { statement: true })), ['any:* unknown/unknown']);
});

test('手書きの plan（未確定の文書）: 静的な文の式は、dynamic の文が間にあっても同じ文に当てる', () => {
  const expressions = { statement: [{ actions: { constant_value: ['s3:GetObject'] }, resources: reference('aws_s3_bucket.b.arn') }] };
  const values = { statement: [{ actions: ['dynamodb:*'], resources: [null] }, { actions: ['s3:GetObject'], resources: [null] }] };
  assert.deepEqual(documentGrants(pendingDocument(values, { statement: [{ resources: [true] }, { resources: [true] }] }, expressions)), ['any:* unknown/all', 'aws_s3_bucket.b listed/listed']);
});

test('手書きの plan（未確定の文書）: source_policy_documents の文書をたどる', () => {
  const inner = { type: 'aws_iam_policy_document', name: 'inner', mode: 'data', values: { statement: [statement({ effect: 'Deny' })] }, unknown: { json: true } };
  const outer = pendingDocument({}, { source_policy_documents: true }, { source_policy_documents: reference('data.aws_iam_policy_document.inner.json') });
  const facts = extractFacts(toPlan({ resources: [bucket, inner, outer, usesDocument('aws_s3_bucket_policy', { bucket: reference('aws_s3_bucket.b') })], generatedFrom: 'test' }));
  assert.equal(exposure(facts, 'aws_s3_bucket.b'), undefined);
});

const aclOf = (grant, extra = {}) => ({ type: 'aws_s3_bucket_acl', name: 'a', values: { access_control_policy: [{ grant }] }, expressions: { bucket: reference('aws_s3_bucket.b'), access_control_policy: [{}] }, ...extra });
const grantee = (group) => ({ permission: 'READ', grantee: [{ type: 'Group', uri: `http://acs.amazonaws.com/groups/global/${group}` }] });
const aclExposure = (...resources) => exposure(extractFacts(toPlan({ resources, generatedFrom: 'test' })), 'aws_s3_bucket.b');

test('手書きの plan（ACL）: 誰にでも許可した grant は公開、読めなければ unknown、他の相手なら無し', () => {
  assert.equal(aclExposure(bucket, aclOf([grantee('AllUsers')])), 'public');
  assert.equal(aclExposure(bucket, aclOf([grantee('AuthenticatedUsers')])), 'public');
  assert.equal(aclExposure(bucket, aclOf([grantee('LogDelivery')])), undefined);
  assert.equal(aclExposure(bucket, aclOf([{ permission: 'READ', grantee: [{ type: 'CanonicalUser', id: 'x' }] }])), undefined);
  assert.equal(aclExposure(bucket, aclOf([], { unknown: { access_control_policy: true } })), 'unknown');
  assert.equal(aclExposure(bucket, aclOf([{ grantee: [{}] }], { unknown: { access_control_policy: [{ grant: [{ grantee: [{ uri: true }] }] }] } })), 'unknown');
  assert.equal(aclExposure({ ...bucket, values: { ...bucket.values, grant: [{ type: 'Group', uri: 'http://acs.amazonaws.com/groups/global/AllUsers', permissions: ['READ'] }] } }), 'public');
  assert.equal(aclExposure({ ...bucket, values: { ...bucket.values, acl: 'authenticated-read' } }), 'public');
});

test('手書きの plan（自身の policy 属性）: 書いたものだけを読む。書かなかった policy は、未確定でも値があっても無し', () => {
  const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: '*', Action: 'sqs:*', Resource: '*' }] });
  const stateOf = (values, unknown, expressions) => exposure(extractFacts(toPlan({ resources: [{ type: 'aws_sqs_queue', name: 'q', values, unknown, expressions }], generatedFrom: 'test' })), 'aws_sqs_queue.q');
  assert.equal(stateOf({ name: 'q', policy }, undefined, { policy: { constant_value: policy } }), 'public');
  assert.equal(stateOf({ name: 'q', policy }), undefined);
  assert.equal(stateOf({ name: 'q' }, { policy: true }), undefined);
  assert.equal(stateOf({ name: 'q' }, { policy: true }, { policy: { references: [] } }), 'unknown');
});

test('手書きの plan（inline_policy 全体が未確定）: ブロックの中の参照から権限を残す', () => {
  const inlineRole = { ...role, unknown: { inline_policy: true }, expressions: { inline_policy: [{ policy: { references: ['aws_s3_bucket.b.arn', 'aws_s3_bucket.b'] } }] } };
  const grantsOf = (sources) => grants(extractFacts(toPlan({ resources: [bucket, inlineRole], generatedFrom: 'test' }), sources), 'aws_iam_role.r');
  assert.deepEqual(grantsOf({}), ['aws_s3_bucket.b listed/unknown']);
  const source = { code: 'resource "aws_iam_role" "r" {\n  inline_policy {\n    policy = jsonencode({\n      Statement = [{\n        Effect = "Allow"\n        Action = "s3:GetObject"\n        Resource = aws_s3_bucket.b.arn\n      }]\n    })\n  }\n}' };
  assert.deepEqual(grantsOf({ 'aws_iam_role.r': source }), ['aws_s3_bucket.b listed/listed']);
  assert.deepEqual(grants(extractFacts(toPlan({ resources: [bucket, { ...role, unknown: { inline_policy: true } }], generatedFrom: 'test' })), 'aws_iam_role.r'), []);
});

// ---------- 機械的な試験 ----------

for (const name of ['tf1', 'tf2']) {
  for (const [label, dir] of [['ソースなし', undefined], ['ソース付き', dirOf(name)]]) {
    test(`実 plan ${name}（${label}）の全位置を未確定にしても、落ちず、公開も対象ごとの権限も弱まらない`, () => {
      const doc = docOf(name);
      const { count, problems } = checkAll(factsOf(doc, dir), planPositions(doc, 'after_unknown', (plan) => factsOf(plan, dir)), { targets: true });
      assert.ok(count > 100);
      assert.deepEqual(problems, []);
    });
  }
}
