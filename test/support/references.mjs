import { readFileSync } from 'node:fs';
import { extractFacts } from '../../model/extract/facts.mjs';
import { reference, toPlan } from '../../model/extract/iac/intermediate.mjs';

const COVERAGE = new URL('../fixtures/coverage/', import.meta.url);
const GENERIC_LABEL = '参照';
const NAME_SUFFIX = /_(?:ids?|arns?|names?)$/;

const linesOf = (file) => readFileSync(new URL(file, COVERAGE), 'utf8').trim().split('\n');

export const candidatesOf = (cloud) => linesOf(`${cloud}-references.txt`).map((line) => line.split(' '));

function expressionAt(path, addresses) {
  const segments = path.split('.');
  return segments.reduceRight((inner, segment, i) => (i === segments.length - 1 ? { [segment]: reference(addresses.flatMap((a) => [`${a}.id`, a])) } : { [segment]: [inner] }), null);
}

function merged(expressions) {
  const into = (target, source) => {
    for (const [key, value] of Object.entries(source)) {
      if (Array.isArray(value) && Array.isArray(target[key])) into(target[key][0], value[0]);
      else target[key] = value;
    }
    return target;
  };
  return expressions.reduce((all, e) => into(all, structuredClone(e)), {});
}

function targetsFor(path, types) {
  const stem = path.split('.').at(-1).replace(NAME_SUFFIX, '');
  const words = stem.split('_');
  for (let i = 0; i < words.length; i += 1) {
    const tail = words.slice(i).join('_');
    const named = types.filter((type) => type.endsWith(`_${tail}`));
    if (named.length) return named;
  }
  return types;
}

export function readingsOf(cloud) {
  const listed = linesOf(`${cloud}.txt`);
  const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: 'references' }), {});
  const nodeTypes = new Set(factsOf(listed.map((type) => ({ type, name: 'x', values: {} }))).resources.filter((r) => r.node).map((r) => r.type));
  const addressOf = (type) => `${type}.t`;
  const byType = Map.groupBy(candidatesOf(cloud), ([type]) => type);
  const readings = {};
  for (const [type, list] of byType) {
    const paths = list.map(([, path]) => path);
    const targetTypesOf = (path) => targetsFor(path, listed).filter((t) => t !== type || nodeTypes.has(t));
    const targets = [...new Set(paths.flatMap(targetTypesOf))].map((t) => ({ type: t, name: 't', values: {} }));
    const expressionOf = (path) => expressionAt(path, targetTypesOf(path).map(addressOf));
    const factsWith = (chosen) => factsOf([{ type, name: 's', values: {}, expressions: merged(chosen.map(expressionOf)) }, ...targets]);
    const signature = (facts) => ({
      meaningful: new Set(facts.relations.filter((r) => r.detail?.label !== GENERIC_LABEL).map((r) => JSON.stringify(r))),
      generic: new Set(facts.relations.filter((r) => r.detail?.label === GENERIC_LABEL).map((r) => JSON.stringify(r))),
      all: JSON.stringify(facts.resources),
    });
    const none = signature(factsWith([]));
    const full = signature(factsWith(paths));
    const differ = (a, b) => a.size !== b.size || [...a].some((x) => !b.has(x));
    for (const path of paths) {
      const alone = signature(factsWith([path]));
      const without = signature(factsWith(paths.filter((p) => p !== path)));
      const changed = (key) => (key === 'all' ? alone.all !== none.all || full.all !== without.all : differ(alone[key], none[key]) || differ(full[key], without[key]));
      readings[`${type} ${path}`] = changed('meaningful') ? 'line' : changed('generic') ? 'generic' : changed('all') ? 'attached' : 'nothing';
    }
  }
  return readings;
}

const ledgerFile = (cloud) => new URL(`${cloud}-references.json`, COVERAGE);

export function ledgerProblems(cloud) {
  const { 理由: reasons, 属性: ledger } = JSON.parse(readFileSync(ledgerFile(cloud), 'utf8'));
  const readings = readingsOf(cloud);
  const candidates = new Set(candidatesOf(cloud).map(([type, path]) => `${type} ${path}`));
  return [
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
}
