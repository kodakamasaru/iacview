// model/fixtures/tf-json/ は同じ構成を HCL と JSON 構文で書いた実際の terraform plan（locals、dynamic、module を含む）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { jsonBlockLine, jsonToHcl } from './json-syntax.mjs';
import { scanStack } from './source.mjs';

const DIR = fileURLToPath(new URL('../../fixtures/tf-json/', import.meta.url));

function factsOf(variant) {
  const { sources, ...rest } = scanStack(`${DIR}${variant}`);
  return extractFacts(JSON.parse(readFileSync(`${DIR}${variant}/plan.json`, 'utf8')), sources, rest);
}

test('JSON 構文の構成は、HCL と同じ事実になる', () => {
  const [hcl, json] = [factsOf('hcl'), factsOf('json')];
  assert.deepEqual(json.resources, hcl.resources);
  assert.deepEqual(json.relations, hcl.relations);
  assert.deepEqual(Object.keys(json.sources).sort(), Object.keys(hcl.sources).sort());
});

test('コード片の行番号は、JSON のファイルのもの', () => {
  const { sources } = scanStack(`${DIR}json`);
  const lines = readFileSync(`${DIR}json/main.tf.json`, 'utf8').split('\n');
  assert.equal(sources['aws_instance.web'].file, 'main.tf.json');
  assert.match(lines[sources['aws_instance.web'].line - 1], /"web"/);
  assert.equal(sources['module.net.aws_vpc.main'].file, 'net/main.tf.json');
});

test('全体が 1 つの式の文字列は式に戻し、文字列の中の式は残す', () => {
  const code = jsonToHcl(JSON.stringify({ resource: { aws_x: { a: { id: '${aws_y.b.id}', arn: '${aws_y.b.arn}/*', pair: '${a.b}-${c.d}', text: 'plain' } } } }));
  assert.equal(code, 'resource "aws_x" "a" {\n  id = aws_y.b.id\n  arn = "${aws_y.b.arn}/*"\n  pair = "${a.b}-${c.d}"\n  text = "plain"\n}');
});

test('配列の書き方のブロックと、コメントのキーを読む', () => {
  const doc = { resource: [{ aws_x: { a: [{ '//': { metadata: {} }, name: 'n' }] } }], data: { aws_y: { b: {} } }, module: { m: [{ source: './m' }] }, locals: [{ l: 1 }] };
  assert.equal(jsonToHcl(JSON.stringify(doc)), 'resource "aws_x" "a" {\n  name = "n"\n}\ndata "aws_y" "b" {\n}\nmodule "m" {\n  source = "./m"\n}\nlocals {\n  l = 1\n}');
});

test('JSON として読めなければ、空のソースにする', () => {
  assert.equal(jsonToHcl('{'), '');
});

test('data と resource の同じ名前を、取り違えない', () => {
  const text = '{\n  "data": {\n    "aws_x": {\n      "a": {}\n    }\n  },\n  "resource": {\n    "aws_x": {\n      "a": {}\n    }\n  }\n}';
  assert.equal(jsonBlockLine(text, 'data.aws_x.a'), 4);
  assert.equal(jsonBlockLine(text, 'aws_x.a'), 9);
});
