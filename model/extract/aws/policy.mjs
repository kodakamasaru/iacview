// IAM ポリシーを、書き方によらず同じ形（statement の配列）にそろえて読む。
//
// 実際のコードでのポリシーの書き方はいくつもあるので、取れるところから順に使う。
//   1. plan で値が確定した JSON     … jsonencode / ヒアドキュメント / 確定したポリシードキュメント
//                                       （Resource は ARN の文字列なので、arn.mjs で名前と突き合わせる）
//   2. data "aws_iam_policy_document" … plan の値の statement（dynamic も展開済み）と、configuration の参照
//   3. 値が確定しない JSON          … 式の参照（どのリソースか）と、ソースに文ごとに書かれた Action と Principal
//
// 値が確定していれば、その値だけを正とする。未確定なら、読めた文のほかに読めない項（var、local、関数の結果など）が
// 式に残っていれば、読めない文を足す。読めた文だけを全部として扱わない。
import { allRefsOf, anyUnknown, blocksOf, refsOf, refsOfType, sameStack, valueAt, UNKNOWN, stripIndex } from '../plan.mjs';
import { resourcesForArn } from './arn.mjs';
import { isNodeResource } from './catalog.mjs';
import { attributeText, stripComments } from '../terraform/source.mjs';

/**
 * @typedef {{ actions: string[], resources: string[], wildcard: boolean, principals: string[],
 *   external?: string[], sourceArns: string[], source: string, estimated?: boolean, certain?: string[], unread?: boolean, targetsUnread?: boolean,
 *   notActions?: string[], notResources?: Array<{ value: string, targets: string[] }>, conditional?: boolean }} Statement
 *   resources / sourceArns はノードのアドレス。source は「どこから読んだか」（根拠の表示用）
 *   external は Resource に書かれた値のうち、入力のどのノードにも合わないもの（別のアカウントの ARN など）
 *   certain は estimated の文のうち、Resource にリソースの ARN そのものが書かれていて対象が確かなもの
 *   unread は誰に許可したかが読めない、targetsUnread は対象が読めない（NotResource や未確定の式）。操作が読めなければ actions が空
 */

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

const POLICY_DOCUMENT = 'aws_iam_policy_document';

/**
 * @param {string[]} [secrets] sensitive の文字列。書かれた値をそのまま正本に残すときに伏せる
 * @param {Record<string, Record<string, string>>} [localTexts] locals の値のコード。キーはモジュールのアドレス（ルートは ""）
 */
export function policyContext(index, sources = {}, secrets = [], localTexts = {}) {
  return { index, sources, secrets, localTexts, candidates: [...index.values()].filter(isNodeResource) };
}

const LOCAL_WORD = /^local\.([\w-]+)$/;

/** prefix のモジュールの local.x の値のコード。無ければ undefined。モジュールのインスタンスのキーは locals に関係ない */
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

/** ポリシー JSON の Condition から aws:SourceArn の値を拾う */
function sourceArnsOf(condition = {}) {
  return Object.values(condition).flatMap((byKey) =>
    Object.entries(byKey ?? {})
      .filter(([k]) => k.toLowerCase() === 'aws:sourcearn')
      .flatMap(([, v]) => arr(v)),
  );
}

/** NotAction と NotResource。除く対象は、値と、それが指す plan のリソースを持つ */
function exclusionsOf(notActions, notResources, ctx, source, references = []) {
  const written = notResources.filter(isWritten);
  return { notActions, notResources: [...written.map((value) => ({ value, targets: targetsOfArn(value, ctx, source) })), ...references.map((address) => ({ value: address, targets: [address] }))] };
}

/** * を含むが * そのものではない（bucket/*、table/* など） */
const isPattern = (resource) => typeof resource === 'string' && resource !== '*' && resource.includes('*');

/** 文の Principal が指す、サービスと誰でも（*） */
export function principalsOf(principal) {
  return arr(principal?.Service).concat(principal === '*' || arr(principal?.AWS).includes('*') ? ['*'] : []);
}

/** 文の Principal が指す、サービス以外の相手（アカウント、ユーザー、ID プロバイダ）。信頼の相手として読む */
function trusteesOf(principal) {
  return [...arr(principal?.AWS), ...arr(principal?.Federated)].filter((p) => p !== '*');
}

/** ポリシードキュメントの ID プロバイダ。ARN が未確定なら、条件のキーの発行元で呼ぶ */
function documentTrustees(value) {
  const issuers = blocksOf(value?.condition).flatMap((c) => String(c.variable ?? '').match(/^[a-z0-9.-]+\.[a-z]+(?=:)/) ?? []);
  return blocksOf(value?.principals).flatMap((p) => (p.type === 'Federated' && !arr(p.identifiers).some((id) => id != null) ? issuers : []));
}

/** ARN が指すリソース。同じ名前が複数のスタックにあれば、ポリシーと同じスタックのものにする */
function targetsOfArn(arn, ctx, source) {
  const found = resourcesForArn(arn, ctx.candidates);
  const owner = ctx.index.get(source);
  const local = owner ? found.filter((a) => sameStack(ctx.index.get(a), owner)) : [];
  return local.length ? local : found;
}

// 入口が値の読めない部分に置いた印だけでできた文字列（?、?/*）。何も書かれていないのと同じで、対象が読めない
const PLACEHOLDER = /^(?!\*$)[?*/]+$/;
const isWritten = (resource) => typeof resource === 'string' && !PLACEHOLDER.test(resource);

/** Resource の値のうち、どのノードにも合わないもの。* はすべての対象で、外の対象ではない */
const externalOf = (resources, ctx, source) => [...new Set(resources.filter((r) => r !== '*' && !targetsOfArn(r, ctx, source).length))];

function fromJson(doc, ctx, source, effect = 'Allow') {
  return arr(doc?.Statement)
    .filter((st) => (st.Effect ?? 'Allow') === effect)
    .map((st) => {
      const written = arr(st.Resource);
      const resources = written.filter(isWritten);
      return {
        actions: arr(st.Action),
        resources: [...new Set(resources.flatMap((r) => targetsOfArn(r, ctx, source)))],
        external: externalOf(resources, ctx, source),
        wildcard: resources.includes('*'),
        patterned: resources.some(isPattern),
        principals: principalsOf(st.Principal),
        trustees: trusteesOf(st.Principal),
        unread: st.NotPrincipal != null,
        targetsUnread: st.NotResource != null || resources.length < written.length,
        ...exclusionsOf(arr(st.NotAction), arr(st.NotResource), ctx, source),
        conditional: st.Condition != null || st.NotPrincipal != null,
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

/** 式の木に書かれた参照 */
const referencesOf = (expr) => (expr == null || typeof expr !== 'object' ? [] : Object.entries(expr).flatMap(([key, value]) => (key === 'references' ? value : key === 'constant_value' || key === 'resolved' ? [] : referencesOf(value))));

/** 値がリソースの属性（またはモジュールの出力）と分かる参照か */
const isResourceRef = (ref) => ref.startsWith('module.') || RESOURCE_ATTRIBUTE.test(stripIndex(ref));

/** 丸ごと未確定になった位置の式に、リソースの属性でない項があるか。要素ごとの未確定（[true]）は、その要素が未確定の属性 */
function unreadTermAt(mask, expr) {
  if (mask === true) return referencesOf(expr).some((ref) => !isResourceRef(ref));
  return mask != null && typeof mask === 'object' && Object.keys(mask).some((key) => unreadTermAt(mask[key], expr?.[key]));
}

/** aws_iam_policy_document の文 1 つ。読めない属性は、式がリソースの属性だけでできていれば指す先が分かっている */
function fromDocumentStatement({ value, mask, cfg }, ctx, doc) {
  const unknownAt = (key) => mask === true || anyUnknown(mask?.[key]);
  const unreadAt = (key) => unknownAt(key) && (!allRefsOf(cfg?.[key], ctx.index).length || unreadTermAt(mask?.[key], cfg?.[key]));
  const list = (key) => arr(value?.[key]).filter((item) => item != null);
  const resources = list('resources');
  const effectUnread = unknownAt('effect');
  const isSourceArn = (variable) => typeof variable === 'string' && variable.toLowerCase() === 'aws:sourcearn';
  const targets = refsOf(cfg?.resources, ctx.index).filter((a) => !NOT_A_TARGET.has(ctx.index.get(a).type));
  // 入口が参照と一緒に渡した定数は、名前の突き合わせのための形で、書かれた値ではない
  const withReferences = cfg?.resources?.references?.length && cfg.resources.constant_value !== undefined;
  const written = resources.filter(isWritten);
  return {
    actions: unknownAt('actions') || unknownAt('not_actions') || list('not_actions').length ? [] : list('actions'),
    resources: [...new Set([...targets, ...resources.flatMap((r) => targetsOfArn(r, ctx, doc.address))])],
    external: withReferences ? [] : externalOf(written, ctx, doc.address),
    wildcard: resources.includes('*'),
    patterned: resources.some(isPattern),
    principals: effectUnread ? [] : blocksOf(value?.principals).flatMap((p) => arr(p.identifiers).filter((id) => id != null)),
    trustees: documentTrustees(value),
    unread: effectUnread || unreadAt('principals') || unreadAt('not_principals') || list('not_principals').length > 0,
    targetsUnread: unreadAt('resources') || unreadAt('not_resources') || list('not_resources').length > 0 || (!withReferences && written.length < resources.length),
    ...exclusionsOf(unknownAt('not_actions') ? [] : list('not_actions'), unknownAt('not_resources') ? [] : list('not_resources'), ctx, doc.address, refsOf(cfg?.not_resources, ctx.index)),
    conditional: blocksOf(value?.condition).length > 0 || blocksOf(cfg?.condition).length > 0 || list('not_principals').length > 0,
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
  return anyUnknown(doc.unknown?.[attr]) ? [...written, ...fromExpression(doc, attr, ctx, codeOfAttribute(doc, attr, ctx))] : written;
}

function fromPolicyDocument(doc, ctx) {
  const json = valueAt(doc, 'json');
  const pending = json === UNKNOWN;
  const statements = documentStatements(doc, pending)
    .filter(({ value }) => value?.effect !== 'Deny')
    .map((statement) => fromDocumentStatement(statement, ctx, doc));
  if (pending) return [...statements, ...NESTED_DOCUMENTS.flatMap((attr) => fromNestedDocuments(doc, attr, ctx))];
  // 確定した JSON が正。式は、ARN の文字列では突き合わせられない対象を拾うためだけに読む
  return [...statements.map((st) => ({ ...st, unread: false, targetsUnread: false, external: [] })), ...fromJson(parseJson(json), ctx, doc.address)];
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

/** 値に、必ず入る *。条件式の片方の * は、入るかどうかが決まらない */
const includesStar = (value) => value.includes('"*"') && !value.replace(TEXT_STRING, '').includes('?');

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
    principals: allowed ? [...new Set(services), ...(values.some(includesStar) ? ['*'] : [])] : [],
    unread: !allowed || !values.length || NOT_PRINCIPAL.test(code) || !values.every((value) => principalRead(value, known)),
  };
}

// 文の区切り（HCL の Action = / actions =、JSON の "Action":）と、コードに書かれた操作・参照
const ACTION_KEY = /\b(?:NotAction|Action|not_actions|actions)"?\s*[=:]/g;
const ACTION_LITERAL = /"([a-z0-9-]+:[A-Za-z0-9*]+)"/g;
// Action の値のうち読める形。"*"、"s3:Get*"、それらだけのリスト。式（var.x、concat(...)、補間）は読めない
const ACTION_TEXT = '"(?:\\*|[a-z0-9-]+:[A-Za-z0-9*]+)"';
const ACTION_VALUE = new RegExp(`^(?:${ACTION_TEXT}|\\[\\s*(?:${ACTION_TEXT}\\s*,?\\s*)*\\])`);
// 値の全体が、操作名の文字列か、その一覧（local の値を読むとき）
const ACTIONS_ONLY = new RegExp(`${ACTION_VALUE.source}$`);
/** local の値のコードが操作名の一覧だけなら、そのコード。違えば null */
const actionsOnly = (text) => (text !== undefined && ACTIONS_ONLY.test(text.trim()) ? text.trim() : null);
const DENY_EFFECT = /\bEffect"?\s*[=:]\s*"Deny"/;
const TEXT_REF = /\b(module\.[\w-]+\.[\w-]+|(?:data\.)?[a-z][a-z0-9_]*\.[\w-]+(?:\[(?:"[^"]*"|\d+)\])?)/g;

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

/** 文の Resource の値。Resource は Action より前にも書ける */
function resourceValue(block) {
  const key = block.match(RESOURCE_KEY);
  return key ? expressionAt(block, key.index + key[0].length) : '';
}

/**
 * 文の Resource に文字列で書かれた対象。ARN そのものはノードと突き合わせる。
 * 補間を含む文字列は値が決まらないので突き合わせず、リソースの参照を含まなければ、書かれたままを外の対象にする
 * @returns {{ named: string[], external: string[] }}
 */
function writtenTargets(target, prefix, resolved, ctx, source) {
  const texts = [...target.replace(REF_INDEX, '').matchAll(TEXT_STRING)].filter((m) => !WHOLE_INTERPOLATION.test(m[0])).map((m) => m[0].slice(1, -1)).filter((text) => text !== '*');
  const named = texts.filter((text) => !text.includes('${')).map((text) => [text, targetsOfArn(text, ctx, source)]);
  const matched = new Set(named.filter(([, found]) => found.length).map(([text]) => text));
  return { named: named.flatMap(([, found]) => found), external: [...new Set(texts.filter((text) => !matched.has(text) && !matchTextRefs(text, prefix, resolved).length))] };
}

// 値が local.x だけの式（後ろは式の終わり）。条件式や比較の一部は当たらない
const LOCAL_VALUE = /^local\.([\w-]+)\s*(?:[,}\]\n]|$)/;

/** 文の先頭の Action の値に書かれた操作。値が local.x そのものなら、その local の値を読む。読めない値なら空 */
function actionsOfSegment(seg, localText = () => undefined) {
  const written = seg.replace(/^[^=:]*[=:]\s*/, '');
  const local = written.match(LOCAL_VALUE);
  const value = NOT_ACTION.test(seg) ? null : (local ? (actionsOnly(localText(local[1])) ?? '') : written).match(ACTION_VALUE);
  return value ? [...new Set([...value[0].matchAll(/"([^"]+)"/g)].map((m) => m[1]))] : [];
}

/**
 * コードに書かれた参照（scope からの相対）を、ポリシーの式が実際に指しているリソースに当てる。
 * prefix はモジュールのキーを持たないので、ブロックのアドレスで比べる。resolved はすでに同じモジュールのインスタンスに絞られている
 */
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

// 文を並べるだけの語。ほかの語（変数、local、file などの関数、文書でないリソースの属性）は読めない項
const POLICY_SYNTAX = /^(?:jsonencode|concat|compact|flatten|Version|Id|Statement|true|false|null|\d+)$/;
const HEREDOC_MARK = /<<[-~]?\s*(\w+)/;
const ATTRIBUTE_KEY = /^\s*[\w-]+\s*=(?!=)/gm;
const FOR_HEAD = /\bfor\s+\w+(?:\s*,\s*\w+)?\s+in\b/g;
const TEMPLATE_TERM = /[$%]\{[^}]*\}/g;
// ARN のパーティション、リージョン、アカウント。補間でも、何を指すかはリソースの部分で決まる
const ARN_HEAD = /"arn:(?:[^:"]*:){4}/g;
const WORD_BREAK = /[\s{}()[\],=:?!<>&|+*/%$]+|\.\.\./;

/** 文の範囲を空白にする。文の中は文ごとに読む */
function blankStatements(text) {
  return [...text.matchAll(ACTION_KEY)]
    .map((m) => enclosingBlock(text, m.index))
    .reduce((rest, [from, to]) => `${rest.slice(0, from)}${' '.repeat(to - from + 1)}${rest.slice(to + 1)}`, text);
}

/** 式の語。文字列は補間の中だけが式で、ヒアドキュメントの印と属性の名前は語ではない */
function wordsOf(text) {
  const mark = text.match(HEREDOC_MARK)?.[1];
  const code = blankStatements(text).replace(ARN_HEAD, '"').replace(HEREDOC_MARK, ' ').replace(ATTRIBUTE_KEY, ' ').replace(FOR_HEAD, ' ');
  const terms = [...code.matchAll(TEMPLATE_TERM)].map((m) => m[0]);
  return [code.replace(TEMPLATE_TERM, ''), ...terms].join(' ').replace(TEXT_STRING, '').replace(REF_INDEX, '').split(WORD_BREAK).filter((word) => word && word !== mark);
}

/**
 * 式の語がすべて読めるか。var はモジュールを呼び出す側の引数を読む。渡していない引数は項にならない
 * @param {string} text
 * @param {string} prefix text があるモジュールのアドレス + "."
 * @param {(word: string, prefix: string) => boolean} known 値が分かる語か
 */
function termsRead(text, prefix, ctx, known) {
  const argumentRead = (word) => {
    const name = word.match(/^var\.([\w-]+)/)?.[1];
    const call = ctx.sources[prefix.slice(0, -1)]?.code;
    return Boolean(name && call !== undefined) && termsRead(attributeText(stripComments(call), name), parentPrefix(prefix.slice(0, -1)), ctx, known);
  };
  // local.x は、値が操作名の一覧のときだけ読める（Action の値として読んでいる）。
  // ほかの値（ARN の参照、文の一覧など）は、相手との突き合わせで値に置き換えていないので読めない項のまま
  const localRead = (word) => actionsOnly(localTextOf(ctx, prefix, word.match(LOCAL_WORD)?.[1])) !== null;
  return wordsOf(text).every((word) => POLICY_SYNTAX.test(word) || known(word, prefix) || argumentRead(word) || localRead(word));
}

/** リソースの属性は何を指すか分かる。モジュールの出力は、plan の中のリソースまでたどれたものだけ */
const isKnownWord = (word, prefix, referenced) => (word.startsWith('module.') ? matchTextRefs(word, prefix, referenced).length > 0 : RESOURCE_ATTRIBUTE.test(word));

/**
 * 値が確定しない JSON のポリシーを、ソースのコードから文ごとに読む。
 * モジュールの変数（var.statements など）から作るポリシーは、モジュールを呼び出す側に書かれた引数も読む。
 * @param {string} code 式のコード
 */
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
  // Deny の文に打ち消されるかもしれないので、Deny のあるコードではどの対象も確かとは言わない
  const statements = texts.map(({ text, prefix: p }) => statementSegments(text).map(({ seg, block }) => ({ actions: actionsOfSegment(seg, (name) => localTextOf(ctx, p, name)), seg, block, p, denies: text.includes('"Deny"') })));
  // 呼び出し側の文の一覧を読めたら、モジュールの中の Action = s.actions はその要素を指す式なので、読めない文にしない
  const fromCaller = statements.slice(1).flat();
  const segmented = [...statements[0].filter((st) => !fromCaller.length || st.actions.length || NOT_ACTION.test(st.seg)), ...fromCaller];
  const knownIn = (p) => (word) => isKnownWord(word, p, referenced);
  // 呼び出し側の文に Principal が無ければ、モジュールの中に書かれている
  const hintsOf = (block, p) => (p === prefix || block.search(PRINCIPAL_KEY) >= 0 ? principalHints(block, knownIn(p)) : principalHints(code, knownIn(prefix)));
  /** コード片に書かれた参照を、var も呼び出し側までたどって、ポリシーの式が指しているリソースに当てる */
  const refsIn = (text, p) => [...new Set([...matchTextRefs(text, p, resolved), ...(p === prefix ? matchTextRefs(callArgsOf(text, callCode), parentPrefix(owner.modulePath), resolved) : [])])];
  return segmented.map(({ actions, seg, block, p, denies }) => {
    const target = resourceValue(block);
    // 図に無い相手（ログや ARN の文字列）を書いた文は、対象が読めないのとは違う。何も読めず操作も読めなければ、残すために対象も読めないとする
    const { named, external } = writtenTargets(target, p, resolved, ctx, owner.address);
    const resources = [...new Set([...refsIn(`${seg}\n${target}`, p), ...named])];
    const wildcard = includesStar(target);
    const targetsUnread = NOT_RESOURCE.test(seg) || (!wildcard && !termsRead(target, p, ctx, (word, q) => knownIn(q)(word))) || (!resources.length && !external.length && !wildcard && (!actions.length || RESOURCE_IN_VARIABLE.test(seg)));
    return {
      actions,
      resources,
      external: targetsUnread ? [] : external,
      certain: denies ? [] : matchTextRefs(arnRefsInResource(seg, (name) => forEachOfBlock(`${p}${name}`, ctx.sources)), p, resolved),
      wildcard,
      patterned: patternInResource(seg),
      ...hintsOf(block, p),
      targetsUnread,
      sourceArns: denies ? [] : refsIn([...seg.matchAll(SOURCE_ARN_VALUE)].map((m) => m[1]).join('\n'), p),
      source: owner.address,
      estimated: true,
    };
  });
}

/** 文に分けられないときの推定: 参照しているノードと、ソースに書かれた Action / Service をまとめて使う */
function fromWholeCode(owner, resources, code, hints) {
  const actions = [...new Set([...code.matchAll(ACTION_LITERAL)].map((m) => m[1]))].filter((a) => !a.startsWith('aws:'));
  const wildcard = /"Resource"\s*:\s*"\*"|Resource\s*=\s*"\*"/.test(code);
  return [{ actions, resources, wildcard, ...hints, targetsUnread: !resources.length, sourceArns: [], source: owner.address, estimated: true }];
}

const ownerCode = (owner, ctx) => stripComments((ctx.sources[owner.address] ?? ctx.sources[stripIndex(owner.address)])?.code ?? '');

const codeOfAttribute = (owner, attr, ctx) => attributeText(ownerCode(owner, ctx), attr);

/**
 * 値が確定しない式を読む。文書、書かれた文のほかに読めない項が残っていれば、読めない文を足す。
 * ソースが無ければ、参照がリソースの属性だけのときは項が残っていないとみなす
 * @param {string} code 式のコード。無ければ空文字
 * @returns {Statement[]}
 */
function fromExpression(owner, attr, ctx, code) {
  const expr = owner.expressions[attr];
  const referenced = allRefsOf(expr, ctx.index);
  const documents = refsOfType(expr, ctx.index, POLICY_DOCUMENT);
  const prefix = owner.modulePath ? `${owner.modulePath}.` : '';
  const documentRef = (word, p) => word.startsWith(`data.${POLICY_DOCUMENT}.`) || (word.startsWith('module.') && matchTextRefs(word, p, documents).length > 0);
  const read = code ? termsRead(code, prefix, ctx, documentRef) : referencesOf(expr).every(isResourceRef);
  const statements = [...documents.flatMap((d) => fromPolicyDocument(ctx.index.get(d), ctx)), ...fromWrittenStatements(owner, attr, ctx, code)];
  // 文に分けられないコードか、ソースが無くて文書のほかの参照を読めないとき
  const inWhole = code.search(ACTION_KEY) < 0 && (!documents.length || (!code && referenced.length > documents.length));
  const whole = inWhole ? fromWholeCode(owner, referenced.filter((a) => isNodeResource(ctx.index.get(a))), code, principalHints(code, (word) => isKnownWord(word, prefix, referenced))) : [];
  return [...statements, ...whole, ...(read || whole.some((st) => st.targetsUnread) ? [] : [fromDocumentStatement({ mask: true }, ctx, owner)])];
}

/** 文書の Deny の文。値が未確定の文書は、式の文を読む */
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

/** ソースの文字列にしかない Deny。文に分けて読まず、あることだけを残す */
const unreadDeny = (source) => ({ actions: [], resources: [], wildcard: true, principals: ['*'], notActions: [], notResources: [], conditional: false, denyUnread: true, source });

/**
 * owner の attr に書かれた Deny の文。許可とは分けて読む。
 * ソースの文字列からしか読めないポリシーの Deny は、中身は読まず、あることだけを残す
 */
export function denyStatementsOf(owner, attr, ctx) {
  const value = valueAt(owner, attr);
  const documents = refsOfType(owner.expressions[attr], ctx.index, POLICY_DOCUMENT).map((d) => ctx.index.get(d)).filter((d) => value === UNKNOWN || value === undefined || valueAt(d, 'json') === value);
  if (documents.length) return documents.flatMap((d) => denyOfDocument(d, ctx));
  if (value === UNKNOWN) return DENY_EFFECT.test(codeOfAttribute(owner, attr, ctx)) ? [unreadDeny(owner.address)] : [];
  return fromJson(parseJson(value), ctx, owner.address, 'Deny');
}

/** ロールの inline_policy ブロックの Deny の文 */
export function inlineDenyStatementsOf(role, ctx) {
  const read = blocksOf(role.values.inline_policy).flatMap((block) => (typeof block?.policy === 'string' ? fromJson(parseJson(block.policy), ctx, role.address, 'Deny') : []));
  const code = ownerCode(role, ctx).split(INLINE_POLICY).slice(1).join('\n');
  return read.length === 0 && DENY_EFFECT.test(code) ? [unreadDeny(role.address)] : read;
}

/**
 * owner の attr（policy や assume_role_policy）に書かれたポリシーを読む
 * @returns {Statement[]}
 */
export function statementsOf(owner, attr, ctx) {
  const value = valueAt(owner, attr);
  if (value === UNKNOWN) return fromExpression(owner, attr, ctx, codeOfAttribute(owner, attr, ctx));
  // 同じ値の文書だけが、この値を作った文書。式の別の枝の文書は読まない。値の無い入口は文書で決める
  const documents = refsOfType(owner.expressions[attr], ctx.index, POLICY_DOCUMENT).map((d) => ctx.index.get(d)).filter((d) => value === undefined || valueAt(d, 'json') === value);
  if (documents.length) return documents.flatMap((d) => fromPolicyDocument(d, ctx));
  const json = parseJson(value);
  return json ? fromJson(json, ctx, owner.address) : [];
}

const INLINE_POLICY = /\binline_policy\s*\{/;

/** ロールのインラインポリシー（inline_policy ブロック）は値として plan に入る。ARN を参照すると値が未確定になるので、ソースから読む */
export function inlinePoliciesOf(role, ctx) {
  const unread = (expr, code) => fromExpression({ ...role, expressions: { ...role.expressions, policy: expr } }, 'policy', ctx, code);
  const written = role.expressions.inline_policy;
  const codes = ownerCode(role, ctx).split(INLINE_POLICY).slice(1).map((block) => attributeText(block, 'policy'));
  // 書いていないブロックも plan では未確定になる
  if (valueAt(role, 'inline_policy') === UNKNOWN) return written === undefined ? [] : unread(written, codes.join('\n'));
  return arr(role.values.inline_policy).flatMap((p, i) => {
    if (p != null && valueAt(role, `inline_policy.${i}.policy`) !== UNKNOWN) return fromJson(parseJson(p.policy), ctx, role.address);
    return unread(arr(written)[i]?.policy, codes[i] ?? '');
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
