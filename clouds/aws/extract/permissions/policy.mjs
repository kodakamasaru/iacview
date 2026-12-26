import { allRefsOf, blocksOf, refsOf, refsOfType, sameStack, valueAt, UNKNOWN } from '../../../../model/extract/plan/plan.mjs';
import { writtenButUnknown } from '../../../../iac/terraform/unknown.mjs';
import { anyUnknown } from '../../../../model/extract/plan/values.mjs';
import { stripIndex } from '../../../../model/extract/plan/address.mjs';
import { resourcesForArn } from '../arn.mjs';
import { isNodeResource } from '../types/catalog.mjs';
import { attributeText, stripComments } from '../../../../iac/terraform/source.mjs';

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

const POLICY_DOCUMENT = 'aws_iam_policy_document';

export function policyContext(index, sources = {}, secrets = [], localTexts = {}) {
  return { index, sources, secrets, localTexts, candidates: [...index.values()].filter(isNodeResource) };
}

const LOCAL_WORD = /^local\.([\w-]+)$/;

function localTextOf(ctx, prefix, name) {
  return ctx.localTexts[prefix.slice(0, -1).replace(REF_INDEX, '')]?.[name];
}

function parseJson(text) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function sourceArnsOf(condition = {}) {
  return Object.values(condition).flatMap((byKey) =>
    Object.entries(byKey ?? {})
      .filter(([k]) => k.toLowerCase() === 'aws:sourcearn')
      .flatMap(([, v]) => arr(v)),
  );
}

function exclusionsOf(notActions, notResources, ctx, source, references = []) {
  const written = notResources.filter(isWritten);
  return { notActions, notResources: [...written.map((value) => ({ value, targets: targetsOfArn(value, ctx, source) })), ...references.map((address) => ({ value: address, targets: [address] }))] };
}

const isPattern = (resource) => typeof resource === 'string' && resource !== '*' && resource.includes('*');

export function principalsOf(principal) {
  return arr(principal?.Service).concat(principal === '*' || arr(principal?.AWS).includes('*') ? ['*'] : []);
}

function trusteesOf(principal) {
  return [...arr(principal?.AWS), ...arr(principal?.Federated)].filter((p) => p !== '*');
}

function documentTrustees(value) {
  const issuers = blocksOf(value?.condition).flatMap((c) => String(c.variable ?? '').match(/^[a-z0-9.-]+\.[a-z]+(?=:)/) ?? []);
  return blocksOf(value?.principals).flatMap((p) => (p.type === 'Federated' && !arr(p.identifiers).some((id) => id != null) ? issuers : []));
}

function targetsOfArn(arn, ctx, source) {
  const found = resourcesForArn(arn, ctx.candidates);
  const owner = ctx.index.get(source);
  const local = owner ? found.filter((a) => sameStack(ctx.index.get(a), owner)) : [];
  return local.length ? local : found;
}

const PLACEHOLDER = /^(?!\*$)[?*/]+$/;
const isWritten = (resource) => typeof resource === 'string' && !PLACEHOLDER.test(resource);

const externalOf = (resources, ctx, source) => [...new Set(resources.filter((r) => r !== '*' && !targetsOfArn(r, ctx, source).length))];

const statement = ({
  actions = [],
  resources = [],
  external = [],
  certainTargets = [],
  wildcard = false,
  patterned = false,
  principals = [],
  trustees = [],
  principalsUnread = false,
  targetsUnread = false,
  notActions = [],
  notResources = [],
  conditional = false,
  sourceArns = [],
  source,
  estimated = false,
  denyUnread = false,
}) => ({ actions, resources, external, certainTargets, wildcard, patterned, principals, trustees, principalsUnread, targetsUnread, notActions, notResources, conditional, sourceArns, source, estimated, denyUnread });

function fromJson(doc, ctx, source, effect = 'Allow') {
  return arr(doc?.Statement)
    .filter((st) => (st.Effect ?? 'Allow') === effect)
    .map((st) => {
      const written = arr(st.Resource);
      const resources = written.filter(isWritten);
      return statement({
        actions: arr(st.Action),
        resources: [...new Set(resources.flatMap((r) => targetsOfArn(r, ctx, source)))],
        external: externalOf(resources, ctx, source),
        wildcard: resources.includes('*'),
        patterned: resources.some(isPattern),
        principals: principalsOf(st.Principal),
        trustees: trusteesOf(st.Principal),
        principalsUnread: st.NotPrincipal != null,
        targetsUnread: st.NotResource != null || resources.length < written.length,
        ...exclusionsOf(arr(st.NotAction), arr(st.NotResource), ctx, source),
        conditional: st.Condition != null || st.NotPrincipal != null,
        sourceArns: [...new Set(sourceArnsOf(st.Condition).flatMap((a) => targetsOfArn(a, ctx, source)))],
        source,
      });
    });
}

const NOT_A_TARGET = new Set(['aws_s3_bucket_policy', 'aws_caller_identity', 'aws_region', 'aws_partition']);

const constantsOf = (block) => Object.fromEntries(Object.entries(block).map(([key, expr]) => [key, Array.isArray(expr) ? blocksOf(expr).map(constantsOf) : expr.constant_value]));

const nonConstantsOf = (block) => Object.fromEntries(Object.entries(block).map(([key, expr]) => [key, Array.isArray(expr) ? blocksOf(expr).map(nonConstantsOf) : expr.constant_value === undefined]));

const sameItems = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

function documentStatements(doc, pending) {
  const blocks = blocksOf(doc.expressions.statement).filter((block) => !block.dynamic);
  const fromConfig = (cfg) => ({ value: constantsOf(cfg), mask: nonConstantsOf(cfg), cfg });
  const values = pending && Array.isArray(doc.values.statement) ? doc.values.statement : [];
  if (!values.length) return [...blocks.map(fromConfig), ...(pending && doc.unknown?.statement === true ? [WHOLLY_UNKNOWN] : [])];
  let next = 0;
  const statements = values.map((value, i) => {
    const actions = blocks[next]?.actions?.constant_value;
    const cfg = blocks[next] && (!actions || !value?.actions || sameItems(actions, value.actions)) ? blocks[next++] : undefined;
    return { value, mask: doc.unknown?.statement?.[i], cfg };
  });
  return [...statements, ...blocks.slice(next).map(fromConfig)];
}

const referencesOf = (expr) => (expr == null || typeof expr !== 'object' ? [] : Object.entries(expr).flatMap(([key, value]) => (key === 'references' ? value : key === 'constant_value' || key === 'resolved' ? [] : referencesOf(value))));

const isResourceRef = (ref) => ref.startsWith('module.') || RESOURCE_ATTRIBUTE.test(stripIndex(ref));

function unreadTermAt(mask, expr) {
  if (mask === true) return referencesOf(expr).some((ref) => !isResourceRef(ref));
  return mask != null && typeof mask === 'object' && Object.keys(mask).some((key) => unreadTermAt(mask[key], expr?.[key]));
}

const WHOLLY_UNKNOWN = Object.freeze({ mask: true });

const unreadStatement = (ctx, owner) => fromDocumentStatement(WHOLLY_UNKNOWN, ctx, owner);

function fromDocumentStatement({ value, mask, cfg }, ctx, doc) {
  const unknownAt = (key) => mask === true || anyUnknown(mask?.[key]);
  const unreadAt = (key) => unknownAt(key) && (!allRefsOf(cfg?.[key], ctx.index).length || unreadTermAt(mask?.[key], cfg?.[key]));
  const list = (key) => arr(value?.[key]).filter((item) => item != null);
  const resources = list('resources');
  const effectUnread = unknownAt('effect');
  const isSourceArn = (variable) => typeof variable === 'string' && variable.toLowerCase() === 'aws:sourcearn';
  const targets = refsOf(cfg?.resources, ctx.index).filter((a) => !NOT_A_TARGET.has(ctx.index.get(a).type));
  const withReferences = cfg?.resources?.references?.length && cfg.resources.constant_value !== undefined;
  const written = resources.filter(isWritten);
  return statement({
    actions: unknownAt('actions') || unknownAt('not_actions') || list('not_actions').length ? [] : list('actions'),
    resources: [...new Set([...targets, ...resources.flatMap((r) => targetsOfArn(r, ctx, doc.address))])],
    external: withReferences ? [] : externalOf(written, ctx, doc.address),
    wildcard: resources.includes('*'),
    patterned: resources.some(isPattern),
    principals: effectUnread ? [] : blocksOf(value?.principals).flatMap((p) => arr(p.identifiers).filter((id) => id != null)),
    trustees: documentTrustees(value),
    principalsUnread: effectUnread || unreadAt('principals') || unreadAt('not_principals') || list('not_principals').length > 0,
    targetsUnread: unreadAt('resources') || unreadAt('not_resources') || list('not_resources').length > 0 || (!withReferences && written.length < resources.length),
    ...exclusionsOf(unknownAt('not_actions') ? [] : list('not_actions'), unknownAt('not_resources') ? [] : list('not_resources'), ctx, doc.address, refsOf(cfg?.not_resources, ctx.index)),
    conditional: blocksOf(value?.condition).length > 0 || blocksOf(cfg?.condition).length > 0 || list('not_principals').length > 0,
    sourceArns: [
      ...blocksOf(cfg?.condition).filter((c) => isSourceArn(c.variable?.constant_value)).flatMap((c) => refsOf(c.values, ctx.index)),
      ...blocksOf(value?.condition).filter((c) => isSourceArn(c.variable)).flatMap((c) => arr(c.values).filter(Boolean).flatMap((a) => targetsOfArn(a, ctx, doc.address))),
    ],
    source: doc.address,
    estimated: effectUnread,
  });
}

const NESTED_DOCUMENTS = ['source_policy_documents', 'override_policy_documents', 'source_json', 'override_json'];

function fromNestedDocuments(doc, attr, ctx) {
  const written = arr(doc.values[attr]).flatMap((text) => fromJson(parseJson(text), ctx, doc.address));
  return anyUnknown(doc.unknown?.[attr]) ? [...written, ...fromExpression(doc, attr, ctx, codeOfAttribute(doc, attr, ctx))] : written;
}

function fromPolicyDocument(doc, ctx) {
  const json = valueAt(doc, 'json');
  const pending = json === UNKNOWN;
  const statements = documentStatements(doc, pending)
    .filter(({ value }) => value?.effect !== 'Deny')
    .map((statement) => fromDocumentStatement(statement, ctx, doc));
  if (pending) return [...statements, ...NESTED_DOCUMENTS.flatMap((attr) => fromNestedDocuments(doc, attr, ctx))];
  return [...statements.map((st) => statement({ ...st, principalsUnread: false, targetsUnread: false, external: [] })), ...fromJson(parseJson(json), ctx, doc.address)];
}

const PRINCIPAL_KEY = /\bprincipals?"?\s*[=:{]/gi;
const EFFECT_KEY = /\bEffect"?\s*[=:]/;
const ALLOW_EFFECT = /\bEffect"?\s*[=:]\s*"Allow"/;
const NOT_PRINCIPAL = /\b(?:NotPrincipal|not_principals)"?\s*[=:{]/;
const NOT_RESOURCE = /\b(?:NotResource|not_resources)"?\s*[=:]/;
const RESOURCE_IN_VARIABLE = /\b(?:Resource|resources)"?\s*[=:]\s*\[?\s*(?:var|local|each)\./;
const NOT_ACTION = /^(?:NotAction|not_actions)/;

function expressionAt(text, at) {
  const start = at + text.slice(at).search(/\S/);
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if ('{[('.includes(c)) depth += 1;
    else if ('}])'.includes(c)) depth -= 1;
    if (depth < 0 || (depth === 0 && !inString && (c === ',' || c === '\n'))) return text.slice(start, i);
  }
  return text.slice(start);
}

const TEXT_STRING = /"(?:[^"\\]|\\.)*"/g;
const STRING_OF_ONE_EXPRESSION = /^"\$\{([^}]*)\}"$/;
const PRINCIPAL_SYNTAX = /[{}[\],=:]|\b(?:AWS|Service|Federated|CanonicalUser|type|identifiers)\b/g;
const REF_INDEX = /(?<=[\w\]])\[[^\]\s]*\]/g;
const RESOURCE_ATTRIBUTE = /^(?!(?:var|local|each|count|path|terraform|self|module)\.)(?:data\.)?[a-z][a-z0-9_]*\.[\w.-]+$/;

const expressionsOutsideLiterals = (value) => value.replace(TEXT_STRING, (text) => text.match(STRING_OF_ONE_EXPRESSION)?.[1] ?? '');

function principalRead(value, known) {
  const expressions = expressionsOutsideLiterals(value);
  const words = expressions.replace(REF_INDEX, '').replace(PRINCIPAL_SYNTAX, ' ').split(/\s+/).filter(Boolean);
  return words.every(known);
}

const hasConditional = (value) => value.replace(TEXT_STRING, '').includes('?');

const alwaysIncludesStar = (value) => value.includes('"*"') && !hasConditional(value);

function principalHints(code, known) {
  const values = [...code.matchAll(PRINCIPAL_KEY)].map((m) => expressionAt(code, m.index + m[0].length - (m[0].endsWith('{') ? 1 : 0)));
  const allowed = !EFFECT_KEY.test(code) || ALLOW_EFFECT.test(code);
  const services = values.flatMap((value) => [...value.matchAll(/([a-z0-9-]+\.amazonaws\.com)/g)].map((m) => m[1]));
  return {
    principals: allowed ? [...new Set(services), ...(values.some(alwaysIncludesStar) ? ['*'] : [])] : [],
    principalsUnread: !allowed || !values.length || NOT_PRINCIPAL.test(code) || !values.every((value) => principalRead(value, known)),
  };
}

const ACTION_KEY = /\b(?:NotAction|Action|not_actions|actions)"?\s*[=:]/g;
const ACTION_LITERAL = /"([a-z0-9-]+:[A-Za-z0-9*]+)"/g;
const ACTION_TEXT = '"(?:\\*|[a-z0-9-]+:[A-Za-z0-9*]+)"';
const ACTION_VALUE = new RegExp(`^(?:${ACTION_TEXT}|\\[\\s*(?:${ACTION_TEXT}\\s*,?\\s*)*\\])`);
const ACTIONS_ONLY = new RegExp(`${ACTION_VALUE.source}$`);
const actionsOnly = (text) => (text !== undefined && ACTIONS_ONLY.test(text.trim()) ? text.trim() : null);
const DENY_EFFECT = /\bEffect"?\s*[=:]\s*"Deny"/;
const TEXT_REF = /\b(module\.[\w-]+\.[\w-]+|(?:data\.)?[a-z][a-z0-9_]*\.[\w-]+(?:\[(?:"[^"]*"|\d+)\])?)/g;

const RESOURCE_KEY = /\b(?:Resource|resources)"?\s*[=:]/;
const AFTER_RESOURCE_KEY = /\b(?:Condition|Principal|principals)"?\s*[=:]/;
const ARN_ITSELF = /(?:[=[,]\s*|"\$\{)(module\.[\w-]+\.[\w-]*arn\b|(?:data\.)?[a-z][a-z0-9_]*\.[\w-]+(?:\[[^\]]+\])?\.arn\b)/g;

function arnRefsInResource(segment) {
  const start = segment.search(RESOURCE_KEY);
  if (start < 0) return '';
  const rest = segment.slice(start);
  const end = rest.search(AFTER_RESOURCE_KEY);
  const text = end < 0 ? rest : rest.slice(0, end);
  return [...text.matchAll(ARN_ITSELF)].map((m) => m[1]).join(' ');
}

function patternInResource(segment) {
  const start = segment.search(RESOURCE_KEY);
  if (start < 0) return false;
  const rest = segment.slice(start);
  const end = rest.search(AFTER_RESOURCE_KEY);
  return [...(end < 0 ? rest : rest.slice(0, end)).matchAll(/"([^"\n]*)"/g)].some((m) => isPattern(m[1]));
}

function enclosingBlock(text, at) {
  const edge = (from, step, open, close) => {
    let depth = 0;
    for (let i = from; i >= 0 && i < text.length; i += step) {
      if (text[i] === open) depth += 1;
      else if (text[i] === close) depth -= 1;
      if (depth < 0) return i;
    }
    return step < 0 ? 0 : text.length;
  };
  return [edge(at, -1, '}', '{'), edge(at, 1, '{', '}')];
}

function statementSegments(text) {
  const starts = [...text.matchAll(ACTION_KEY)].map((m) => m.index);
  return starts
    .map((start, i) => {
      const [from, to] = enclosingBlock(text, start);
      return { seg: text.slice(start, Math.min(starts[i + 1] ?? text.length, to)), block: text.slice(from, to) };
    })
    .filter(({ block }) => !DENY_EFFECT.test(block));
}

function resourceValue(block) {
  const key = block.match(RESOURCE_KEY);
  return key ? expressionAt(block, key.index + key[0].length) : '';
}

function writtenTargets(target, prefix, resolved, ctx, source) {
  const texts = [...target.replace(REF_INDEX, '').matchAll(TEXT_STRING)].filter((m) => !STRING_OF_ONE_EXPRESSION.test(m[0])).map((m) => m[0].slice(1, -1)).filter((text) => text !== '*');
  const named = texts.filter((text) => !text.includes('${')).map((text) => [text, targetsOfArn(text, ctx, source)]);
  const matched = new Set(named.filter(([, found]) => found.length).map(([text]) => text));
  return { named: named.flatMap(([, found]) => found), external: [...new Set(texts.filter((text) => !matched.has(text) && !matchTextRefs(text, prefix, resolved).length))] };
}

const LOCAL_VALUE = /^local\.([\w-]+)\s*(?:[,}\]\n]|$)/;

function actionsOfSegment(seg, localText = () => undefined) {
  const written = seg.replace(/^[^=:]*[=:]\s*/, '');
  const local = written.match(LOCAL_VALUE);
  const value = NOT_ACTION.test(seg) ? null : (local ? (actionsOnly(localText(local[1])) ?? '') : written).match(ACTION_VALUE);
  return value ? [...new Set([...value[0].matchAll(/"([^"]+)"/g)].map((m) => m[1]))] : [];
}

function matchTextRefs(segment, prefix, resolved) {
  const refs = [...segment.matchAll(TEXT_REF)].map((m) => m[1]);
  return [...new Set(refs.flatMap((t) => {
    if (t.startsWith('module.')) {
      const call = `${prefix}${t.split('.').slice(0, 2).join('.')}.`;
      return resolved.filter((a) => stripIndex(a).startsWith(call));
    }
    const block = `${prefix}${stripIndex(t)}`;
    const index = t.slice(stripIndex(t).length);
    return resolved.filter((a) => stripIndex(a) === block && a.endsWith(index));
  }))];
}

const SOURCE_ARN_VALUE = /"?aws:sourcearn"?\s*[:=]\s*(\[[^\]]*\]|[^\n}]+)/gi;

const VAR_REF = /\bvar\.([\w-]+)(?:\.([\w-]+))?/g;

const isStatementList = (code) => code.search(ACTION_KEY) >= 0;

function callArgsOf(segment, callCode) {
  return [...segment.matchAll(VAR_REF)]
    .map(([, name, field]) => {
      const arg = attributeText(callCode, name);
      return (field && attributeText(arg, field)) || arg;
    })
    .filter((arg) => !isStatementList(arg))
    .join('\n');
}

function parentPrefix(modulePath) {
  const parts = modulePath.split('.');
  return parts.length > 2 ? `${parts.slice(0, -2).join('.')}.` : '';
}

const POLICY_SYNTAX = /^(?:jsonencode|concat|compact|flatten|Version|Id|Statement|true|false|null|\d+)$/;
const HEREDOC_MARK = /<<[-~]?\s*(\w+)/;
const ATTRIBUTE_KEY = /^\s*[\w-]+\s*=(?!=)/gm;
const FOR_HEAD = /\bfor\s+\w+(?:\s*,\s*\w+)?\s+in\b/g;
const TEMPLATE_TERM = /[$%]\{[^}]*\}/g;
const ARN_HEAD = /"arn:(?:[^:"]*:){4}/g;
const WORD_BREAK = /[\s{}()[\],=:?!<>&|+*/%$]+|\.\.\./;

function blankStatements(text) {
  return [...text.matchAll(ACTION_KEY)]
    .map((m) => enclosingBlock(text, m.index))
    .reduce((rest, [from, to]) => `${rest.slice(0, from)}${' '.repeat(to - from + 1)}${rest.slice(to + 1)}`, text);
}

function wordsOf(text) {
  const mark = text.match(HEREDOC_MARK)?.[1];
  const code = blankStatements(text).replace(ARN_HEAD, '"').replace(HEREDOC_MARK, ' ').replace(ATTRIBUTE_KEY, ' ').replace(FOR_HEAD, ' ');
  const terms = [...code.matchAll(TEMPLATE_TERM)].map((m) => m[0]);
  return [code.replace(TEMPLATE_TERM, ''), ...terms].join(' ').replace(TEXT_STRING, '').replace(REF_INDEX, '').split(WORD_BREAK).filter((word) => word && word !== mark);
}

function termsRead(text, prefix, ctx, known) {
  const argumentRead = (word) => {
    const name = word.match(/^var\.([\w-]+)/)?.[1];
    const call = ctx.sources[prefix.slice(0, -1)]?.code;
    return Boolean(name && call !== undefined) && termsRead(attributeText(stripComments(call), name), parentPrefix(prefix.slice(0, -1)), ctx, known);
  };
  const localRead = (word) => actionsOnly(localTextOf(ctx, prefix, word.match(LOCAL_WORD)?.[1])) !== null;
  return wordsOf(text).every((word) => POLICY_SYNTAX.test(word) || known(word, prefix) || argumentRead(word) || localRead(word));
}

const isKnownWord = (word, prefix, referenced) => (word.startsWith('module.') ? matchTextRefs(word, prefix, referenced).length > 0 : RESOURCE_ATTRIBUTE.test(word));

function fromWrittenStatements(owner, attr, ctx, code) {
  const referenced = allRefsOf(owner.expressions[attr], ctx.index);
  const resolved = referenced.filter((a) => isNodeResource(ctx.index.get(a)));
  const prefix = owner.modulePath ? `${owner.modulePath}.` : '';
  const vars = [...new Set(referencesOf(owner.expressions[attr]).filter((r) => r.startsWith('var.')).map((r) => r.split('.')[1]))];
  const callCode = stripComments(owner.modulePath ? ctx.sources[owner.modulePath]?.code ?? '' : '');
  const texts = [
    { text: code, prefix },
    ...vars.map((v) => ({ text: attributeText(callCode, v), prefix: parentPrefix(owner.modulePath) })),
  ];
  const statements = texts.map(({ text, prefix: p }) => statementSegments(text).map(({ seg, block }) => ({ actions: actionsOfSegment(seg, (name) => localTextOf(ctx, p, name)), seg, block, p, denies: text.includes('"Deny"') })));
  const fromCaller = statements.slice(1).flat();
  const segmented = [...statements[0].filter((st) => !fromCaller.length || st.actions.length || NOT_ACTION.test(st.seg)), ...fromCaller];
  const knownIn = (p) => (word) => isKnownWord(word, p, referenced);
  const hintsOf = (block, p) => (p === prefix || block.search(PRINCIPAL_KEY) >= 0 ? principalHints(block, knownIn(p)) : principalHints(code, knownIn(prefix)));
  const refsIn = (text, p) => [...new Set([...matchTextRefs(text, p, resolved), ...(p === prefix ? matchTextRefs(callArgsOf(text, callCode), parentPrefix(owner.modulePath), resolved) : [])])];
  return segmented.map(({ actions, seg, block, p, denies }) => {
    const target = resourceValue(block);
    const { named, external } = writtenTargets(target, p, resolved, ctx, owner.address);
    const resources = [...new Set([...refsIn(`${seg}\n${target}`, p), ...named])];
    const wildcard = alwaysIncludesStar(target);
    const targetsUnread = NOT_RESOURCE.test(seg) || (!wildcard && !termsRead(target, p, ctx, (word, q) => knownIn(q)(word))) || (!resources.length && !external.length && !wildcard && (!actions.length || RESOURCE_IN_VARIABLE.test(seg)));
    return statement({
      actions,
      resources,
      external: targetsUnread ? [] : external,
      certainTargets: denies ? [] : matchTextRefs(arnRefsInResource(seg), p, resolved),
      wildcard,
      patterned: patternInResource(seg),
      ...hintsOf(block, p),
      targetsUnread,
      sourceArns: denies ? [] : refsIn([...seg.matchAll(SOURCE_ARN_VALUE)].map((m) => m[1]).join('\n'), p),
      source: owner.address,
      estimated: true,
    });
  });
}

function fromWholeCode(owner, resources, code, hints) {
  const actions = [...new Set([...code.matchAll(ACTION_LITERAL)].map((m) => m[1]))].filter((a) => !a.startsWith('aws:'));
  const wildcard = /"Resource"\s*:\s*"\*"|Resource\s*=\s*"\*"/.test(code);
  return [statement({ actions, resources, wildcard, ...hints, targetsUnread: !resources.length, source: owner.address, estimated: true })];
}

const ownerCode = (owner, ctx) => stripComments((ctx.sources[owner.address] ?? ctx.sources[stripIndex(owner.address)])?.code ?? '');

const codeOfAttribute = (owner, attr, ctx) => attributeText(ownerCode(owner, ctx), attr);

function fromExpression(owner, attr, ctx, code) {
  const expr = owner.expressions[attr];
  const referenced = allRefsOf(expr, ctx.index);
  const documents = refsOfType(expr, ctx.index, POLICY_DOCUMENT);
  const prefix = owner.modulePath ? `${owner.modulePath}.` : '';
  const documentRef = (word, p) => word.startsWith(`data.${POLICY_DOCUMENT}.`) || (word.startsWith('module.') && matchTextRefs(word, p, documents).length > 0);
  const read = code ? termsRead(code, prefix, ctx, documentRef) : referencesOf(expr).every(isResourceRef);
  const statements = [...documents.flatMap((d) => fromPolicyDocument(ctx.index.get(d), ctx)), ...fromWrittenStatements(owner, attr, ctx, code)];
  const inWhole = code.search(ACTION_KEY) < 0 && (!documents.length || (!code && referenced.length > documents.length));
  const whole = inWhole ? fromWholeCode(owner, referenced.filter((a) => isNodeResource(ctx.index.get(a))), code, principalHints(code, (word) => isKnownWord(word, prefix, referenced))) : [];
  const unreadTermsLeft = !read && !whole.some((st) => st.targetsUnread);
  return [...statements, ...whole, ...(unreadTermsLeft ? [unreadStatement(ctx, owner)] : [])];
}

function denyOfDocument(doc, ctx) {
  const json = valueAt(doc, 'json');
  if (json !== UNKNOWN && json !== undefined) return fromJson(parseJson(json), ctx, doc.address, 'Deny');
  const own = documentStatements(doc, json === UNKNOWN).filter(({ value }) => value?.effect === 'Deny').map((statement) => fromDocumentStatement(statement, ctx, doc));
  const nested = NESTED_DOCUMENTS.flatMap((attr) => [
    ...arr(doc.values[attr]).flatMap((text) => fromJson(parseJson(text), ctx, doc.address, 'Deny')),
    ...refsOfType(doc.expressions[attr], ctx.index, POLICY_DOCUMENT).filter((d) => d !== doc.address).flatMap((d) => denyOfDocument(ctx.index.get(d), ctx)),
  ]);
  return [...own, ...nested];
}

const unreadDeny = (source) => statement({ wildcard: true, principals: ['*'], denyUnread: true, source });

function documentsProducing(owner, attr, value, ctx) {
  const documents = refsOfType(owner.expressions[attr], ctx.index, POLICY_DOCUMENT).map((d) => ctx.index.get(d));
  return value === UNKNOWN || value === undefined ? documents : documents.filter((d) => valueAt(d, 'json') === value);
}

export function denyStatementsOf(owner, attr, ctx) {
  const value = valueAt(owner, attr);
  const documents = documentsProducing(owner, attr, value, ctx);
  if (documents.length) return documents.flatMap((d) => denyOfDocument(d, ctx));
  if (value === UNKNOWN) return DENY_EFFECT.test(codeOfAttribute(owner, attr, ctx)) ? [unreadDeny(owner.address)] : [];
  return fromJson(parseJson(value), ctx, owner.address, 'Deny');
}

export function inlineDenyStatementsOf(role, ctx) {
  const read = blocksOf(role.values.inline_policy).flatMap((block) => (typeof block?.policy === 'string' ? fromJson(parseJson(block.policy), ctx, role.address, 'Deny') : []));
  const code = ownerCode(role, ctx).split(INLINE_POLICY).slice(1).join('\n');
  return read.length === 0 && DENY_EFFECT.test(code) ? [unreadDeny(role.address)] : read;
}

export function statementsOf(owner, attr, ctx) {
  const value = valueAt(owner, attr);
  if (value === UNKNOWN) return fromExpression(owner, attr, ctx, codeOfAttribute(owner, attr, ctx));
  const documents = documentsProducing(owner, attr, value, ctx);
  if (documents.length) return documents.flatMap((d) => fromPolicyDocument(d, ctx));
  const json = parseJson(value);
  return json ? fromJson(json, ctx, owner.address) : [];
}

const INLINE_POLICY = /\binline_policy\s*\{/;

export function inlinePoliciesOf(role, ctx) {
  const fromCode = (expr, code) => fromExpression({ ...role, expressions: { ...role.expressions, policy: expr } }, 'policy', ctx, code);
  const written = role.expressions.inline_policy;
  const codes = ownerCode(role, ctx).split(INLINE_POLICY).slice(1).map((block) => attributeText(block, 'policy'));
  if (writtenButUnknown(role, 'inline_policy')) return fromCode(written, codes.join('\n'));
  if (valueAt(role, 'inline_policy') === UNKNOWN) return [];
  return arr(role.values.inline_policy).flatMap((p, i) => {
    if (p != null && valueAt(role, `inline_policy.${i}.policy`) !== UNKNOWN) return fromJson(parseJson(p.policy), ctx, role.address);
    return fromCode(arr(written)[i]?.policy, codes[i] ?? '');
  });
}

export function managedPolicyOf(arn) {
  if (typeof arn !== 'string' || !arn.includes(':policy/')) return null;
  return { managed: arn.split('/').at(-1), customer: !arn.includes(':iam::aws:policy/') };
}
