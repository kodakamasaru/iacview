// IAM ポリシーを、書き方によらず同じ形（statement の配列）にそろえて読む。
//
// 実際のコードでのポリシーの書き方はいくつもあるので、取れるところから順に使う。
//   1. plan で値が確定した JSON     … jsonencode / ヒアドキュメント / 確定したポリシードキュメント
//                                       （Resource は ARN の文字列なので、arn.mjs で名前と突き合わせる）
//   2. data "aws_iam_policy_document" … plan の値の statement（dynamic も展開済み）と、configuration の参照
//   3. 値が確定しない JSON          … 式の参照（どのリソースか）と、ソースに文ごとに書かれた Action と Principal
import { allRefsOf, anyUnknown, blocksOf, refsOf, refsOfType, sameStack, valueAt, UNKNOWN, stripIndex } from '../plan.mjs';
import { resourcesForArn } from './arn.mjs';
import { isNodeResource } from './catalog.mjs';
import { attributeText, stripComments } from '../terraform/source.mjs';

/**
 * @typedef {{ actions: string[], resources: string[], wildcard: boolean, principals: string[],
 *   sourceArns: string[], source: string, estimated?: boolean, certain?: string[], unread?: boolean, targetsUnread?: boolean }} Statement
 *   resources / sourceArns はノードのアドレス。source は「どこから読んだか」（根拠の表示用）
 *   certain は estimated の文のうち、Resource にリソースの ARN そのものが書かれていて対象が確かなもの
 *   unread は誰に許可したかが読めない、targetsUnread は対象が読めない（NotResource や未確定の式）。操作が読めなければ actions が空
 */

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function policyContext(index, sources = {}) {
  return { index, sources, candidates: [...index.values()].filter(isNodeResource) };
}

function parseJson(text) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** ポリシー JSON の Condition から aws:SourceArn の値を拾う */
function sourceArnsOf(condition = {}) {
  return Object.values(condition).flatMap((byKey) =>
    Object.entries(byKey ?? {})
      .filter(([k]) => k.toLowerCase() === 'aws:sourcearn')
      .flatMap(([, v]) => arr(v)),
  );
}

/** * を含むが * そのものではない（bucket/*、table/* など） */
const isPattern = (resource) => typeof resource === 'string' && resource !== '*' && resource.includes('*');

/** 文の Principal が指す、サービスと誰でも（*） */
export function principalsOf(principal) {
  return arr(principal?.Service).concat(principal === '*' || arr(principal?.AWS).includes('*') ? ['*'] : []);
}

/** ARN が指すリソース。同じ名前が複数のスタックにあれば、ポリシーと同じスタックのものにする */
function targetsOfArn(arn, ctx, source) {
  const found = resourcesForArn(arn, ctx.candidates);
  const owner = ctx.index.get(source);
  const local = owner ? found.filter((a) => sameStack(ctx.index.get(a), owner)) : [];
  return local.length ? local : found;
}

function fromJson(doc, ctx, source) {
  return arr(doc?.Statement)
    .filter((st) => (st.Effect ?? 'Allow') === 'Allow')
    .map((st) => {
      const resources = arr(st.Resource);
      return {
        actions: arr(st.Action),
        resources: [...new Set(resources.flatMap((r) => targetsOfArn(r, ctx, source)))],
        wildcard: resources.includes('*'),
        patterned: resources.some(isPattern),
        principals: principalsOf(st.Principal),
        unread: st.NotPrincipal != null,
        targetsUnread: st.NotResource != null,
        sourceArns: [...new Set(sourceArnsOf(st.Condition).flatMap((a) => targetsOfArn(a, ctx, source)))],
        source,
      };
    });
}

// Resource の式に参照が出ても、権限の対象にはならないもの（ARN の組み立てや、モジュールの出力の依存）
const NOT_A_TARGET = new Set(['aws_s3_bucket_policy', 'aws_caller_identity', 'aws_region', 'aws_partition']);

/** ブロックの式の定数を、plan の値の形にする */
const constantsOf = (block) => Object.fromEntries(Object.entries(block).map(([key, expr]) => [key, Array.isArray(expr) ? blocksOf(expr).map(constantsOf) : expr.constant_value]));

/** ブロックの式のうち定数でないところを、after_unknown の形にする */
const nonConstantsOf = (block) => Object.fromEntries(Object.entries(block).map(([key, expr]) => [key, Array.isArray(expr) ? blocksOf(expr).map(nonConstantsOf) : expr.constant_value === undefined]));

const sameItems = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * 文書の文を、plan の値と未確定の印と式の組にする。式は dynamic の文には無いので、書かれた順に、操作の定数が合う値に当てる。
 * JSON が確定しているか値の無い文書は、式の定数を値として読む
 */
function documentStatements(doc, pending) {
  const blocks = blocksOf(doc.expressions.statement).filter((block) => !block.dynamic);
  const fromConfig = (cfg) => ({ value: constantsOf(cfg), mask: nonConstantsOf(cfg), cfg });
  const values = pending && Array.isArray(doc.values.statement) ? doc.values.statement : [];
  if (!values.length) return [...blocks.map(fromConfig), ...(pending && doc.unknown?.statement === true ? [{ mask: true }] : [])];
  let next = 0;
  const statements = values.map((value, i) => {
    const actions = blocks[next]?.actions?.constant_value;
    const cfg = blocks[next] && (!actions || !value?.actions || sameItems(actions, value.actions)) ? blocks[next++] : undefined;
    return { value, mask: doc.unknown?.statement?.[i], cfg };
  });
  return [...statements, ...blocks.slice(next).map(fromConfig)];
}

/** aws_iam_policy_document の文 1 つ。読めない属性は、式に plan の中の参照があれば指す先が分かっている */
function fromDocumentStatement({ value, mask, cfg }, ctx, doc) {
  const unknownAt = (key) => mask === true || anyUnknown(mask?.[key]);
  const unreadAt = (key) => unknownAt(key) && !allRefsOf(cfg?.[key], ctx.index).length;
  const list = (key) => arr(value?.[key]).filter((item) => item != null);
  const resources = list('resources');
  const effectUnread = unknownAt('effect');
  const isSourceArn = (variable) => typeof variable === 'string' && variable.toLowerCase() === 'aws:sourcearn';
  const targets = refsOf(cfg?.resources, ctx.index).filter((a) => !NOT_A_TARGET.has(ctx.index.get(a).type));
  return {
    actions: unknownAt('actions') || unknownAt('not_actions') || list('not_actions').length ? [] : list('actions'),
    resources: [...new Set([...targets, ...resources.flatMap((r) => targetsOfArn(r, ctx, doc.address))])],
    wildcard: resources.includes('*'),
    patterned: resources.some(isPattern),
    principals: effectUnread ? [] : blocksOf(value?.principals).flatMap((p) => arr(p.identifiers).filter((id) => id != null)),
    unread: effectUnread || unreadAt('principals') || unreadAt('not_principals') || list('not_principals').length > 0,
    targetsUnread: unreadAt('resources') || unreadAt('not_resources') || list('not_resources').length > 0,
    sourceArns: [
      ...blocksOf(cfg?.condition).filter((c) => isSourceArn(c.variable?.constant_value)).flatMap((c) => refsOf(c.values, ctx.index)),
      ...blocksOf(value?.condition).filter((c) => isSourceArn(c.variable)).flatMap((c) => arr(c.values).filter(Boolean).flatMap((a) => targetsOfArn(a, ctx, doc.address))),
    ],
    source: doc.address,
    // Deny かもしれない文の許可は、確かとは言わない
    ...(effectUnread ? { estimated: true } : {}),
  };
}

// 文書に重ねる別の文書。文書を指す参照はその文書を読む
const NESTED_DOCUMENTS = ['source_policy_documents', 'override_policy_documents', 'source_json', 'override_json'];

function fromNestedDocuments(doc, attr, ctx) {
  const written = arr(doc.values[attr]).flatMap((text) => fromJson(parseJson(text), ctx, doc.address));
  if (!anyUnknown(doc.unknown?.[attr])) return written;
  const nested = refsOfType(doc.expressions[attr], ctx.index, 'aws_iam_policy_document');
  return [...written, ...(nested.length ? nested.flatMap((d) => fromPolicyDocument(ctx.index.get(d), ctx)) : [fromDocumentStatement({ mask: true }, ctx, doc)])];
}

function fromPolicyDocument(doc, ctx) {
  const json = valueAt(doc, 'json');
  const pending = json === UNKNOWN;
  const statements = documentStatements(doc, pending)
    .filter(({ value }) => value?.effect !== 'Deny')
    .map((statement) => fromDocumentStatement(statement, ctx, doc));
  if (pending) return [...statements, ...NESTED_DOCUMENTS.flatMap((attr) => fromNestedDocuments(doc, attr, ctx))];
  // 確定した JSON が正。式は、ARN の文字列では突き合わせられない対象を拾うためだけに読む
  return [...statements.map((st) => ({ ...st, unread: false, targetsUnread: false })), ...fromJson(parseJson(json), ctx, doc.address)];
}

// 文の Principal の書き出し。値は続きの式を読む
const PRINCIPAL_KEY = /\bprincipals?"?\s*[=:{]/gi;
const EFFECT_KEY = /\bEffect"?\s*[=:]/;
const ALLOW_EFFECT = /\bEffect"?\s*[=:]\s*"Allow"/;
// 書かれた以外のすべてを指す書き方。何が残るかは書かれた値から決まらない
const NOT_PRINCIPAL = /\b(?:NotPrincipal|not_principals)"?\s*[=:{]/;
const NOT_RESOURCE = /\b(?:NotResource|not_resources)"?\s*[=:]/;
// Resource の値が変数や local そのもの。ソースからは何を指すか読めない
const RESOURCE_IN_VARIABLE = /\b(?:Resource|resources)"?\s*[=:]\s*\[?\s*(?:var|local|each)\./;
const NOT_ACTION = /^(?:NotAction|not_actions)/;

/** at から始まる式の文字列。括弧の外の改行かカンマ、外側の閉じ括弧で終わる */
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
// 文字列全体が補間（"${var.x}"）。"arn:aws:iam::${var.account}:root" は値が変わっても ARN のまま
const WHOLE_INTERPOLATION = /^"\$\{([^}]*)\}"$/;
// 文字列のほかに Principal の値に書かれる語。括弧と鍵
const PRINCIPAL_SYNTAX = /[{}[\],=:]|\b(?:AWS|Service|Federated|CanonicalUser|type|identifiers)\b/g;
// 添字（x[0]、x["a"]、x[*]、x[each.key]）は参照の一部
const REF_INDEX = /(?<=[\w\]])\[[^\]\s]*\]/g;
const RESOURCE_ATTRIBUTE = /^(?!(?:var|local|each|count|path|terraform|self|module)\.)(?:data\.)?[a-z][a-z0-9_]*\.[\w.-]+$/;

/** Principal の値が、文字列と known の参照だけでできているか。変数、関数、条件式は何を指すか読めない */
function principalRead(value, known) {
  const expressions = value.replace(TEXT_STRING, (text) => text.match(WHOLE_INTERPOLATION)?.[1] ?? '');
  const words = expressions.replace(REF_INDEX, '').replace(PRINCIPAL_SYNTAX, ' ').split(/\s+/).filter(Boolean);
  return words.every(known);
}

/** Principal の値に、必ず入る *。条件式の片方の * は、入るかどうかが決まらない */
const includesAnyone = (value) => value.includes('"*"') && !value.replace(TEXT_STRING, '').includes('?');

/**
 * コードから読める、誰に許可したかの手がかり。code は文 1 つ。
 * @param {string} code
 * @param {(word: string) => boolean} known 値が plan の中のリソースの属性と分かる参照か
 */
function principalHints(code, known) {
  const values = [...code.matchAll(PRINCIPAL_KEY)].map((m) => expressionAt(code, m.index + m[0].length - (m[0].endsWith('{') ? 1 : 0)));
  const allowed = !EFFECT_KEY.test(code) || ALLOW_EFFECT.test(code);
  const services = values.flatMap((value) => [...value.matchAll(/([a-z0-9-]+\.amazonaws\.com)/g)].map((m) => m[1]));
  return {
    principals: allowed ? [...new Set(services), ...(values.some(includesAnyone) ? ['*'] : [])] : [],
    unread: !allowed || !values.length || NOT_PRINCIPAL.test(code) || !values.every((value) => principalRead(value, known)),
  };
}

// 文の区切り（HCL の Action = / actions =、JSON の "Action":）と、コードに書かれた操作・参照
const ACTION_KEY = /\b(?:NotAction|Action|not_actions|actions)"?\s*[=:]/g;
const ACTION_LITERAL = /"([a-z0-9-]+:[A-Za-z0-9*]+)"/g;
// Action の値のうち読める形。"*"、"s3:Get*"、それらだけのリスト。式（var.x、concat(...)、補間）は読めない
const ACTION_TEXT = '"(?:\\*|[a-z0-9-]+:[A-Za-z0-9*]+)"';
const ACTION_VALUE = new RegExp(`^(?:${ACTION_TEXT}|\\[\\s*(?:${ACTION_TEXT}\\s*,?\\s*)*\\])`);
const DENY_EFFECT = /\bEffect"?\s*[=:]\s*"Deny"/;
const TEXT_REF = /\b(module\.[\w-]+\.[\w-]+|(?:data\.)?[a-z][a-z0-9_]*\.[\w-]+(?:\[(?:"[^"]*"|\d+)\])?)/g;
const WILDCARD_RESOURCE = /"Resource"\s*:\s*"\*"|Resource\s*=\s*"\*"|resources\s*=\s*\[\s*"\*"\s*\]/;

const RESOURCE_KEY = /\b(?:Resource|resources)"?\s*[=:]/;
const AFTER_RESOURCE_KEY = /\b(?:Condition|Principal|principals)"?\s*[=:]/;
// Resource の値が ARN そのもの（x.arn、"${x.arn}/*"）。文字列の途中の参照は、そのリソースを指すとは限らない
const ARN_ITSELF = /(?:[=[,]\s*|"\$\{)(module\.[\w-]+\.[\w-]*arn\b|(?:data\.)?[a-z][a-z0-9_]*\.[\w-]+(?:\[[^\]]+\])?\.arn\b)/g;

// [for x in 式 : 値.arn]。if で絞る for は当てはまらない
const FOR_ARN = /\[\s*for\s+(?:\w+\s*,\s*)?(\w+)\s+in\s+([^:\]]+?)\s*:\s*(\S+)\.arn\s*\]/g;

/** for 式の中身が、ブロックのインスタンスを全部指すなら、そのブロック。決められなければ null */
function blockOfWholeLoop([, loopVar, iterable, value], forEachOf) {
  if (value === loopVar) return iterable;
  const indexed = value.match(/^(.+)\[(\w+)\]$/);
  // x[s] は、x の for_each と同じ式を回しているときだけ全インスタンスになる
  return indexed?.[2] === loopVar && forEachOf(indexed[1]) === iterable ? indexed[1] : null;
}

/** 文の Resource の部分に、ARN そのものとして書かれた参照（全インスタンスを回す for 式を含む） */
function arnRefsInResource(segment, forEachOf) {
  const start = segment.search(RESOURCE_KEY);
  if (start < 0) return '';
  const rest = segment.slice(start);
  const end = rest.search(AFTER_RESOURCE_KEY);
  const text = end < 0 ? rest : rest.slice(0, end);
  const direct = [...text.matchAll(ARN_ITSELF)].map((m) => m[1]);
  const looped = [...text.matchAll(FOR_ARN)].map((m) => blockOfWholeLoop(m, forEachOf)).filter(Boolean);
  return [...direct, ...looped].join(' ');
}

const FOR_EACH = /^\s*for_each\s*=\s*(?:toset\(\s*)?(.+?)(?:\s*\))?\s*$/m;

/** ブロックの for_each の式（toset は除く）。ソースが無ければ null */
function forEachOfBlock(block, sources) {
  return sources[block]?.code.match(FOR_EACH)?.[1] ?? null;
}

/** 文の Resource の部分に、* そのものではない * を含む文字列があるか */
function patternInResource(segment) {
  const start = segment.search(RESOURCE_KEY);
  if (start < 0) return false;
  const rest = segment.slice(start);
  const end = rest.search(AFTER_RESOURCE_KEY);
  return [...(end < 0 ? rest : rest.slice(0, end)).matchAll(/"([^"\n]*)"/g)].some((m) => isPattern(m[1]));
}

/** at を囲む { } の範囲。Effect や Principal は Action より前にも後にも書ける */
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

/**
 * コードを「Action = / actions =」ごとに区切る（文の中は Action が Resource より前に書かれることが多い）。Deny の文は許可ではないので読まない
 * @returns {Array<{ seg: string, block: string }>} seg は Action からの続き、block は文の全体
 */
function statementSegments(text) {
  const starts = [...text.matchAll(ACTION_KEY)].map((m) => m.index);
  return starts
    .map((start, i) => {
      const [from, to] = enclosingBlock(text, start);
      return { seg: text.slice(start, Math.min(starts[i + 1] ?? text.length, to)), block: text.slice(from, to) };
    })
    .filter(({ block }) => !DENY_EFFECT.test(block));
}

/** 文の先頭の Action の値に書かれた操作。読めない値なら空 */
function actionsOfSegment(seg) {
  const value = NOT_ACTION.test(seg) ? null : seg.replace(/^[^=:]*[=:]\s*/, '').match(ACTION_VALUE);
  return value ? [...new Set([...value[0].matchAll(/"([^"]+)"/g)].map((m) => m[1]))] : [];
}

/** コードに書かれた参照（scope からの相対）を、ポリシーの式が実際に指しているリソースに当てる */
function matchTextRefs(segment, prefix, resolved) {
  const refs = [...segment.matchAll(TEXT_REF)].map((m) => m[1]);
  return [...new Set(refs.flatMap((t) => {
    const full = `${prefix}${t}`;
    if (t.startsWith('module.')) {
      const call = `${prefix}${t.split('.').slice(0, 2).join('.')}.`;
      return resolved.filter((a) => a.startsWith(call));
    }
    return resolved.filter((a) => a === full || (!/\]$/.test(full) && a.startsWith(`${full}[`)));
  }))];
}

// Condition の aws:SourceArn の値（文字列 1 つ、または配列）
const SOURCE_ARN_VALUE = /"?aws:sourcearn"?\s*[:=]\s*(\[[^\]]*\]|[^\n}]+)/gi;

const VAR_REF = /\bvar\.([\w-]+)(?:\.([\w-]+))?/g;

/** 文の中の var.x / var.x.field を、モジュールを呼び出す側に書かれた引数のコードに置き換えたもの */
function callArgsOf(segment, callCode) {
  return [...segment.matchAll(VAR_REF)]
    .map(([, name, field]) => {
      const arg = attributeText(callCode, name);
      return (field && attributeText(arg, field)) || arg;
    })
    // 引数そのものが文の一覧（var.statements など）なら、文の単位で別に読んでいる
    .filter((arg) => arg.search(ACTION_KEY) < 0)
    .join('\n');
}

function parentPrefix(modulePath) {
  const parts = modulePath.split('.');
  return parts.length > 2 ? `${parts.slice(0, -2).join('.')}.` : '';
}

/**
 * 値が確定しない JSON のポリシーを、ソースのコードから文ごとに読む。
 * モジュールの変数（var.statements など）から作るポリシーは、モジュールを呼び出す側に書かれた引数も読む。
 * 文に分けられなければ、参照しているノードにソースに書かれたすべての Action を当てる
 */
function fromUnknownJson(owner, attr, ctx) {
  const code = stripComments((ctx.sources[owner.address] ?? ctx.sources[stripIndex(owner.address)])?.code ?? '');
  const referenced = allRefsOf(owner.expressions[attr], ctx.index);
  const resolved = referenced.filter((a) => isNodeResource(ctx.index.get(a)));
  const prefix = owner.modulePath ? `${owner.modulePath}.` : '';
  const vars = [...new Set((owner.expressions[attr]?.references ?? []).filter((r) => r.startsWith('var.')).map((r) => r.split('.')[1]))];
  const callCode = stripComments(owner.modulePath ? ctx.sources[owner.modulePath]?.code ?? '' : '');
  const texts = [
    { text: code, prefix },
    ...vars.map((v) => ({ text: attributeText(callCode, v), prefix: parentPrefix(owner.modulePath) })),
  ];
  // Deny の文に打ち消されるかもしれないので、Deny のあるコードではどの対象も確かとは言わない
  const statements = texts.map(({ text, prefix: p }) => statementSegments(text).map(({ seg, block }) => ({ actions: actionsOfSegment(seg), seg, block, p, denies: text.includes('"Deny"') })));
  // 呼び出し側の文の一覧を読めたら、モジュールの中の Action = s.actions はその要素を指す式なので、読めない文にしない
  const fromCaller = statements.slice(1).flat();
  const segmented = [...statements[0].filter((st) => !fromCaller.length || st.actions.length || NOT_ACTION.test(st.seg)), ...fromCaller];
  /** リソースの属性は何を指すか分かる。モジュールの出力は、plan の中のリソースまでたどれたものだけ */
  const knownIn = (p) => (word) => (word.startsWith('module.') ? matchTextRefs(word, p, referenced).length > 0 : RESOURCE_ATTRIBUTE.test(word));
  // 呼び出し側の文に Principal が無ければ、モジュールの中に書かれている
  const hintsOf = (block, p) => (p === prefix || block.search(PRINCIPAL_KEY) >= 0 ? principalHints(block, knownIn(p)) : principalHints(code, knownIn(prefix)));
  if (segmented.length || code.search(ACTION_KEY) >= 0) {
    /** コード片に書かれた参照を、var も呼び出し側までたどって、ポリシーの式が指しているリソースに当てる */
    const refsIn = (text, p) => [...new Set([...matchTextRefs(text, p, resolved), ...(p === prefix ? matchTextRefs(callArgsOf(text, callCode), parentPrefix(owner.modulePath), resolved) : [])])];
    return segmented.map(({ actions, seg, block, p, denies }) => {
      const resources = refsIn(seg, p);
      const wildcard = WILDCARD_RESOURCE.test(seg);
      return {
        actions,
        resources,
        certain: denies ? [] : matchTextRefs(arnRefsInResource(seg, (block) => forEachOfBlock(`${p}${block}`, ctx.sources)), p, resolved),
        wildcard,
        patterned: patternInResource(seg),
        ...hintsOf(block, p),
        // 図に無い相手（ログや ARN の文字列）を書いた文は、対象が読めないのとは違う。操作も読めなければ、残すために対象も読めないとする
        targetsUnread: NOT_RESOURCE.test(seg) || (!resources.length && !wildcard && (!actions.length || RESOURCE_IN_VARIABLE.test(seg))),
        sourceArns: denies ? [] : refsIn([...seg.matchAll(SOURCE_ARN_VALUE)].map((m) => m[1]).join('\n'), p),
        source: owner.address,
        estimated: true,
      };
    });
  }
  return fromWholeCode(owner, resolved, code, principalHints(code, knownIn(prefix)));
}

/** 文に分けられないときの推定: 参照しているノードと、ソースに書かれた Action / Service をまとめて使う */
function fromWholeCode(owner, resources, code, hints) {
  const actions = [...new Set([...code.matchAll(ACTION_LITERAL)].map((m) => m[1]))].filter((a) => !a.startsWith('aws:'));
  const wildcard = /"Resource"\s*:\s*"\*"|Resource\s*=\s*"\*"/.test(code);
  return [{ actions, resources, wildcard, ...hints, targetsUnread: !resources.length, sourceArns: [], source: owner.address, estimated: true }];
}

/**
 * owner の attr（policy や assume_role_policy）に書かれたポリシーを読む
 * @returns {Statement[]}
 */
export function statementsOf(owner, attr, ctx) {
  const docs = refsOfType(owner.expressions[attr], ctx.index, 'aws_iam_policy_document');
  if (docs.length) return docs.flatMap((d) => fromPolicyDocument(ctx.index.get(d), ctx));
  const value = valueAt(owner, attr);
  if (value === UNKNOWN) return fromUnknownJson(owner, attr, ctx);
  const json = parseJson(value);
  return json ? fromJson(json, ctx, owner.address) : [];
}

/** ロールのインラインポリシー（inline_policy ブロック）は値として plan に入る。ARN を参照すると値が未確定になるので、ソースから読む */
export function inlinePoliciesOf(role, ctx) {
  const unread = (expr) => fromUnknownJson({ ...role, expressions: { ...role.expressions, policy: expr } }, 'policy', ctx);
  const written = role.expressions.inline_policy;
  // 書いていないブロックも plan では未確定になる
  if (valueAt(role, 'inline_policy') === UNKNOWN) return written === undefined ? [] : unread(written);
  return arr(role.values.inline_policy).flatMap((p, i) => {
    if (p != null && valueAt(role, `inline_policy.${i}.policy`) !== UNKNOWN) return fromJson(parseJson(p.policy), ctx, role.address);
    return unread(arr(written)[i]?.policy);
  });
}

/**
 * 管理ポリシーの ARN → 名前と、顧客管理か。顧客管理のポリシーは中身が名前で決まらない
 *   "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole" → { managed: "AWSLambdaBasicExecutionRole", customer: false }
 *   "arn:aws:iam::123456789012:policy/app" → { managed: "app", customer: true }
 */
export function managedPolicyOf(arn) {
  if (typeof arn !== 'string' || !arn.includes(':policy/')) return null;
  return { managed: arn.split('/').at(-1), customer: !arn.includes(':iam::aws:policy/') };
}
