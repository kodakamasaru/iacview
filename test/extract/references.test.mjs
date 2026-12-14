import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { candidatesOf, readingsOf } from '../support/references.mjs';

const CLOUDS = ['aws', 'azure', 'gcp', 'cloudflare'];
const ledgerFile = (cloud) => new URL(`../fixtures/coverage/${cloud}-references.json`, import.meta.url);

for (const cloud of CLOUDS.filter((c) => existsSync(ledgerFile(c)))) {
  test(`${cloud}: ほかのリソースを指す属性は、線になるか、線にしない理由が表にある`, () => {
    const { 理由: reasons, 属性: ledger } = JSON.parse(readFileSync(ledgerFile(cloud), 'utf8'));
    const readings = readingsOf(cloud);
    const candidates = new Set(candidatesOf(cloud).map(([type, path]) => `${type} ${path}`));
    const problems = [
      ...Object.entries(readings)
        .filter(([key, reading]) => reading !== 'line' && ledger[key]?.[0] !== reading)
        .map(([key, reading]) => (ledger[key] ? `${key}: 表は ${ledger[key][0]}、実際は ${reading}` : `${key}: ${reading}（表に理由が無い）`)),
      ...Object.keys(ledger)
        .filter((key) => readings[key] === 'line')
        .map((key) => `${key}: 線になったので表から消す`),
      ...Object.keys(ledger)
        .filter((key) => !candidates.has(key))
        .map((key) => `${key}: 候補に無い`),
      ...Object.entries(ledger)
        .filter(([, [, reason]]) => !(reason in reasons))
        .map(([key, [, reason]]) => `${key}: 理由 ${reason} が無い`),
    ];
    assert.deepEqual(problems, []);
  });
}
