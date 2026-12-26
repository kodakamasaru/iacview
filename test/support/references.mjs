import { readFileSync } from 'node:fs';
import { extractFacts } from '../../model/extract/facts.mjs';
import { reference, toPlan } from '../../iac/intermediate.mjs';

const coverageFile = (cloud, name) => new URL(`../../clouds/${cloud}/test/coverage/${cloud}${name}`, import.meta.url);
const GENERIC_LABEL = '参照';
const NAME_SUFFIX = /_(?:ids?|arns?|names?)$/;
const PLACEMENT_ROLES = new Set(['network', 'subnet']);
const SELF = 'self';

const linesOf = (cloud, name) => readFileSync(coverageFile(cloud, name), 'utf8').trim().split('\n');

export const candidatesOf = (cloud) => linesOf(cloud, '-references.txt').map((line) => line.split(' '));

const linesFile = (cloud) => coverageFile(cloud, '-reference-lines.txt');

const nested = (path, leaf) => {
  const segments = path.split('.');
  return segments.reduceRight((inner, segment, i) => (i === segments.length - 1 ? { [segment]: leaf } : { [segment]: [inner] }), null);
};

const referenceTo = (addresses) => reference(addresses.flatMap((a) => [`${a}.id`, a]));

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

const stemOf = (path) => path.split('.').at(-1).replace(NAME_SUFFIX, '');
const guessedExactly = (path, types) => types.some((type) => type.endsWith(`_${stemOf(path)}`));

function targetsFor(path, types) {
  const words = stemOf(path).split('_');
  for (let i = 0; i < words.length; i += 1) {
    const tail = words.slice(i).join('_');
    const named = types.filter((type) => type.endsWith(`_${tail}`));
    if (named.length) return named;
  }
  return types;
}

const namesItself = (type, path) => !path.includes('.') && type.endsWith(`_${stemOf(path)}`);

const typeOfAddress = (address) => address.split('.')[0];
const relationName = (r) => `${r.type}:${r.detail?.label ?? ''}>${typeOfAddress(r.to)}`;

function cloudOf(cloud) {
  const listed = linesOf(cloud, '.txt');
  const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: 'references' }), {});
  const kinds = new Map(factsOf(listed.map((type) => ({ type, name: 'x', values: {} }))).resources.map((r) => [r.type, { node: r.node, role: r.role, offPath: Boolean(r.offPath) }]));
  const isNode = (type) => Boolean(kinds.get(type)?.node);
  const targetTypesOf = (type, path) => targetsFor(path, listed).filter((t) => t !== type || isNode(t));
  return { listed, factsOf, kinds, isNode, targetTypesOf, guessed: (path) => !guessedExactly(path, listed) };
}

function readingsWith({ listed, factsOf, targetTypesOf }, cloud) {
  const byType = Map.groupBy(candidatesOf(cloud), ([type]) => type);
  const readings = {};
  const lines = [];
  const addressOf = (type) => `${type}.t`;
  for (const [type, list] of byType) {
    const paths = list.map(([, path]) => path);
    const targets = [...new Set(paths.flatMap((path) => targetTypesOf(type, path)))].map((t) => ({ type: t, name: 't', values: {} }));
    const expressionOf = (path) => nested(path, referenceTo(targetTypesOf(type, path).map(addressOf)));
    const factsWith = (chosen) => factsOf([{ type, name: 's', values: {}, expressions: merged(chosen.map(expressionOf)) }, ...targets]);
    const signature = (facts) => ({
      meaningful: new Set(facts.relations.filter((r) => r.detail?.label !== GENERIC_LABEL).map((r) => JSON.stringify(r))),
      generic: new Set(facts.relations.filter((r) => r.detail?.label === GENERIC_LABEL).map((r) => JSON.stringify(r))),
      all: JSON.stringify(facts.resources),
    });
    const none = signature(factsWith([]));
    const full = signature(factsWith(paths));
    const added = (a, b) => [...a].filter((x) => !b.has(x));
    const differ = (a, b) => a.size !== b.size || added(a, b).length > 0;
    for (const path of paths) {
      const alone = signature(factsWith([path]));
      const without = signature(factsWith(paths.filter((p) => p !== path)));
      const changed = (key) => (key === 'all' ? alone.all !== none.all || full.all !== without.all : differ(alone[key], none[key]) || differ(full[key], without[key]));
      readings[`${type} ${path}`] = changed('meaningful') ? 'line' : changed('generic') ? 'generic' : changed('all') ? 'attached' : 'nothing';
      if (readings[`${type} ${path}`] === 'line') {
        const names = [...added(alone.meaningful, none.meaningful), ...added(full.meaningful, without.meaningful)].map((json) => relationName(JSON.parse(json)));
        lines.push(`${type} ${path} ${[...new Set(names)].sort().join(' ')}`);
      }
    }
  }
  return { readings, lines: lines.sort() };
}

export function referenceLines(cloud) {
  return readingsWith(cloudOf(cloud), cloud).lines;
}

function pairChanges(context, key, pair) {
  const { factsOf, targetTypesOf, listed } = context;
  const [type, path] = key.split(' ');
  const resourceOf = (t, name) => ({ type: t, name, values: {}, expressions: {} });
  const targetsOfPath = pair.先 ? [pair.先].flat() : targetTypesOf(type, path);
  const partners = (pair.相手 ?? []).map(([owner, partnerPath, value], i) => ({ owner, partnerPath, value, name: `p${i}` }));
  const isType = (value) => typeof value === 'string' && listed.includes(value);
  const leafOf = (value, name) => (value === SELF ? referenceTo([`${type}.s`]) : referenceTo([`${value}.${name}`]));
  const build = (withAttribute) => {
    const source = resourceOf(type, 's');
    const others = [];
    for (const partner of partners) {
      const owner = partner.owner === SELF ? source : { ...resourceOf(partner.owner, partner.name) };
      if (partner.owner !== SELF) others.push(owner);
      if (partner.value === SELF || isType(partner.value)) owner.expressions = merged([owner.expressions, nested(partner.partnerPath, leafOf(partner.value, partner.name))]);
      else owner.values = { ...owner.values, [partner.partnerPath]: partner.value.値 };
      if (isType(partner.value)) others.push(resourceOf(partner.value, partner.name));
    }
    if (withAttribute) source.expressions = merged([source.expressions, nested(path, referenceTo(targetsOfPath.map((t) => `${t}.t`)))]);
    return factsOf([source, ...others, ...targetsOfPath.map((t) => resourceOf(t, 't'))]);
  };
  const meaningful = (facts) => new Set(facts.relations.filter((r) => r.detail?.label !== GENERIC_LABEL).map((r) => JSON.stringify(r)));
  const [withIt, withoutIt] = [meaningful(build(true)), meaningful(build(false))];
  return withIt.size !== withoutIt.size || [...withIt].some((x) => !withoutIt.has(x));
}

function reasonProblem(context, key, [reading, reason, pair]) {
  const [type, path] = key.split(' ');
  const declared = pair && '先' in pair ? [pair.先].flat().filter(Boolean) : null;
  const targets = declared ?? context.targetTypesOf(type, path);
  const needsTarget = ['ノードでない', '所属'].includes(reason) && context.isNode(type) && !declared && context.guessed(path);
  if (needsTarget) return `${key}: ${reason} だが、指す先を名前から推せない。表の 3 つめに 先 を書く`;
  const checks = {
    参照の線: () => (reading !== 'generic' ? '読み方が generic でない' : namesItself(type, path) ? '属性の名前が自分の種類を指す。自分の名前にする' : true),
    詳細: () => reading === 'attached' || '読み方が attached でない',
    ノードでない: () => !context.isNode(type) || targets.every((t) => !context.isNode(t)) || '自分も指す先の候補もノードになる',
    所属: () => !context.isNode(type) || targets.every((t) => !context.isNode(t) || PLACEMENT_ROLES.has(context.kinds.get(t)?.role)) || '指す先の候補に置き場所でないノードがある',
    線を引かない種類: () => context.kinds.get(type)?.offPath || context.kinds.get(type)?.role === 'identity' || '処理の線を持つ種類',
    先を指定: () => (pair?.先 ? pairChanges(context, key, pair) || '書いた先を入れても線にならない' : '先が書いていない'),
    組: () => (pair ? pairChanges(context, key, pair) || '組の相手を入れても、この属性で関係が変わらない' : '組の相手が書いていない'),
  };
  const result = checks[reason]?.() ?? true;
  return result === true ? null : `${key}: ${reason} だが${result}`;
}

const ledgerFile = (cloud) => coverageFile(cloud, '-references.json');

export function ledgerProblems(cloud) {
  const { 理由: reasons, 属性: ledger } = JSON.parse(readFileSync(ledgerFile(cloud), 'utf8'));
  const context = cloudOf(cloud);
  const { readings, lines } = readingsWith(context, cloud);
  const recorded = readFileSync(linesFile(cloud), 'utf8').trim().split('\n');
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
    ...Object.entries(ledger)
      .map(([key, entry]) => reasonProblem(context, key, entry))
      .filter(Boolean),
    ...lines.filter((line) => !recorded.includes(line)).map((line) => `線の記録に無い: ${line}（node scripts/references/reference-lines.mjs ${cloud} で書き直す）`),
    ...recorded.filter((line) => !lines.includes(line)).map((line) => `線の記録にあるが、もう引かれない: ${line}`),
  ];
}
