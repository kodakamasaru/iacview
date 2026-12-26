import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { toPlan } from '../../../iac/intermediate.mjs';
import { constant } from '../../../test/support/inputs/input.mjs';

const exposureOf = (cluster) => {
  const facts = extractFacts(toPlan({ resources: [cluster], generatedFrom: '手書き', providers: { google: { name: 'google', expressions: { project: constant('here') } } } }));
  return facts.resources.find((r) => r.id === 'google_container_cluster.c').exposure;
};

const cluster = (expressions) => ({ type: 'google_container_cluster', name: 'c', values: { name: 'c', location: 'asia-northeast1' }, unknown: { private_cluster_config: true }, expressions: { name: constant('c'), ...expressions } });

test('書かれていないブロックが未確定でも、API の既定値で読む', () => {
  assert.equal(exposureOf(cluster({})), 'public');
});

test('書かれたブロックが未確定なら、読めないとする', () => {
  assert.equal(exposureOf(cluster({ private_cluster_config: [{ enable_private_endpoint: constant(true) }] })), 'unknown');
});
