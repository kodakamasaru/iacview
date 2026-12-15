#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { namesTypeByTail } from '../../model/extract/links.mjs';

const ROOT = process.cwd();
const CLOUDS = ['aws', 'azure', 'gcp'];
const COVERAGE = 'test/fixtures/coverage';

const linesOf = (path) => readFileSync(resolve(ROOT, path), 'utf8').trim().split('\n').filter(Boolean);

function rowProblems(cloud, rows, candidates, types) {
  const label = (row) => `${cloud}: ${row.attribute ? `attribute ${row.attribute}` : `targets ${row.targets}`} → ${row.label}`;
  const targetRows = rows.filter((row) => !row.attribute);
  const reachedByTarget = (source, segments, target) => targetRows.some((row) => row.targets.test(target) && target !== source && segments.some((segment) => namesTypeByTail(segment, target)));
  return rows.flatMap((row) => {
    const targets = types.filter((type) => row.targets.test(type));
    if (!targets.length) return [`${label(row)}: 指す先の種類がどれも一覧に無い`];
    if (!row.attribute) {
      const reached = candidates.some(({ segments }) => targets.some((target) => segments.some((segment) => namesTypeByTail(segment, target))));
      return reached ? [] : [`${label(row)}: 種類の名前の最後の 2 語を含む属性がスキーマに無い。使われない行は消す`];
    }
    const matched = candidates.filter(({ segments }) => segments.some((segment) => row.attribute.test(segment)));
    if (!matched.length) return [`${label(row)}: この名前の属性がスキーマに無い。使われない行は消す`];
    const sameLabel = targetRows.filter((other) => other.label === row.label);
    const covered = !row.inbound && sameLabel.length && matched.every(({ type, segments }) => targets.every((target) => reachedByTarget(type, segments, target) && sameLabel.some((other) => other.targets.test(target))));
    return covered ? [`${label(row)}: 指す先の種類の行だけで同じ線になる。この行は消す`] : [];
  });
}

async function problemsOf(cloud, servicesPath, candidatesPath, typesPath) {
  const { ATTRIBUTE_FLOWS } = await import(pathToFileURL(resolve(ROOT, servicesPath)).href);
  const candidates = linesOf(candidatesPath).map((line) => {
    const [type, path] = line.split(' ');
    return { type, segments: path.split('.') };
  });
  return rowProblems(cloud, ATTRIBUTE_FLOWS, candidates, linesOf(typesPath));
}

const given = process.argv.slice(2);
const checks = given.length === 3 ? [['given', ...given]] : CLOUDS.map((cloud) => [cloud, join('model/extract', cloud, 'services.mjs'), join(COVERAGE, `${cloud}-references.txt`), join(COVERAGE, `${cloud}.txt`)]);
const found = (await Promise.all(checks.map((args) => problemsOf(...args)))).flat();
for (const line of found) console.error(line);
if (found.length) {
  console.error(`${found.length} 件`);
  process.exit(1);
}
