import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { factsOfPath } from '../../../test/support/inputs/input.mjs';
import { factsWithSource } from '../../../test/support/inputs/terraform.mjs';

const DIR = fileURLToPath(new URL('../../../test/fixtures/tf-json/', import.meta.url));

const factsOf = (variant) => factsOfPath(`${DIR}${variant}/plan.json`, `${DIR}${variant}`);

const EMPTY_PLAN = { configuration: { root_module: {} }, planned_values: { root_module: {} } };

const sourcesOfJson = (doc) => factsWithSource(EMPTY_PLAN, { 'main.tf.json': typeof doc === 'string' ? doc : JSON.stringify(doc) }).sources;

test('JSON 構文の構成は、HCL と同じ事実になる', () => {
  const [hcl, json] = [factsOf('hcl'), factsOf('json')];
  assert.deepEqual(json.resources, hcl.resources);
  assert.deepEqual(json.relations, hcl.relations);
  assert.deepEqual(Object.keys(json.sources).sort(), Object.keys(hcl.sources).sort());
});

test('コード片の行番号は、JSON のファイルのもの', () => {
  const { sources } = factsOf('json');
  const lines = readFileSync(`${DIR}json/main.tf.json`, 'utf8').split('\n');
  assert.equal(sources['aws_instance.web'].file, 'main.tf.json');
  assert.match(lines[sources['aws_instance.web'].line - 1], /"web"/);
  assert.equal(sources['module.net.aws_vpc.main'].file, 'net/main.tf.json');
});

test('コード片では、全体が 1 つの式の文字列は式に戻し、文字列の中の式は残す', () => {
  const sources = sourcesOfJson({ resource: { aws_x: { a: { id: '${aws_y.b.id}', arn: '${aws_y.b.arn}/*', pair: '${a.b}-${c.d}', text: 'plain' } } } });
  assert.equal(sources['aws_x.a'].code, 'resource "aws_x" "a" {\n  id = aws_y.b.id\n  arn = "${aws_y.b.arn}/*"\n  pair = "${a.b}-${c.d}"\n  text = "plain"\n}');
});

test('配列の書き方のブロックと、コメントのキーを読む', () => {
  const sources = sourcesOfJson({ resource: [{ aws_x: { a: [{ '//': { metadata: {} }, name: 'n' }] } }], data: { aws_y: { b: {} } }, module: { m: [{ source: './m' }] }, locals: [{ l: 1 }] });
  assert.deepEqual(Object.fromEntries(Object.entries(sources).map(([address, s]) => [address, s.code])), {
    'aws_x.a': 'resource "aws_x" "a" {\n  name = "n"\n}',
    'data.aws_y.b': 'data "aws_y" "b" {\n}',
    'module.m': 'module "m" {\n  source = "./m"\n}',
  });
});

test('JSON として読めなければ、空のソースにする', () => {
  assert.deepEqual(sourcesOfJson('{'), {});
});

test('data と resource の同じ名前を、取り違えない', () => {
  const sources = sourcesOfJson('{\n  "data": {\n    "aws_x": {\n      "a": {}\n    }\n  },\n  "resource": {\n    "aws_x": {\n      "a": {}\n    }\n  }\n}');
  assert.equal(sources['data.aws_x.a'].line, 4);
  assert.equal(sources['aws_x.a'].line, 9);
});
