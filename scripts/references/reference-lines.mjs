#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { referenceLines } from '../../test/support/references.mjs';

const [cloud] = process.argv.slice(2);
if (!cloud) {
  console.error('使い方: node scripts/references/reference-lines.mjs <クラウド>');
  process.exit(1);
}
const lines = referenceLines(cloud);
writeFileSync(new URL(`../../clouds/${cloud}/test/coverage/${cloud}-reference-lines.txt`, import.meta.url), `${lines.join('\n')}\n`);
console.log(`${cloud}: ${lines.length} 件`);
