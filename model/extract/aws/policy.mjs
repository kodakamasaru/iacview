// IAM ポリシーを、書き方によらず同じ形（statement の配列）にそろえて読む。
//
// 実際のコードでのポリシーの書き方はいくつもあるので、取れるところから順に使う。
//   1. data "aws_iam_policy_document" … configuration の statement（actions は定数、resources は参照）
//   2. plan で値が確定した JSON     … jsonencode / ヒアドキュメント / 確定したポリシードキュメント
//                                       （Resource は ARN の文字列なので、arn.mjs で名前と突き合わせる）
//   3. 値が確定しない JSON          … 式の参照（どのリソースか）と、ソースに書かれた Action の文字列
import { refsOf, refsOfType, sameStack, valueAt, UNKNOWN, stripIndex } from '../plan.mjs';
import { resourcesForArn } from './arn.mjs';
import { isNodeResource } from './catalog.mjs';
import { attributeText } from '../terraform/source.mjs';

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

/** 定数も参照も無い式。入口が、読めない部分をこの形で渡す */
const unreadExpr = (expr) => expr?.references?.length === 0 && expr.constant_value === undefined;

function fromPolicyDocument(doc, ctx) {
  const json = valueAt(doc, 'json');
  const pending = json === UNKNOWN;
  const configStatements = (doc.expressions.statement ?? []).filter((st) => st.effect?.constant_value !== 'Deny').map((st) => ({
    actions: st.actions?.constant_value ?? [],
    resources: [
      ...refsOf(st.resources, ctx.index).filter((a) => !NOT_A_TARGET.has(ctx.index.get(a).type)),
      ...(pending ? arr(st.resources?.constant_value).flatMap((r) => targetsOfArn(r, ctx, doc.address)) : []),
    ],
    wildcard: (st.resources?.constant_value ?? []).includes('*'),
    patterned: (st.resources?.constant_value ?? []).some(isPattern),
    principals: (st.principals ?? []).flatMap((p) => p.identifiers?.constant_value ?? []),
    unread: pending && (st.not_principals?.length > 0 || (st.principals ?? []).some((p) => unreadExpr(p.identifiers))),
    targetsUnread: pending && (st.not_resources != null || unreadExpr(st.resources)),
    sourceArns: (st.condition ?? []).filter((c) => c.variable?.constant_value === 'aws:SourceArn').flatMap((c) => refsOf(c.values, ctx.index)),
    source: doc.address,
  }));
  // dynamic "statement" や source_policy_documents は configuration に現れないので、確定した JSON も読む
  const documents = pending ? arr(valueAt(doc, 'source_policy_documents')) : [json];
  return [...configStatements, ...documents.flatMap((text) => fromJson(parseJson(text), ctx, doc.address))];
}

// 誰にでも許可する文（Principal = "*"、Principal = { AWS = "*" }、AWS は配列も）。Principal 自体が読めなければ、誰に許可したかは分からない
const PUBLIC_PRINCIPAL = /\bPrincipal"?\s*[=:]\s*(?:"\*"|\{[^}]*\bAWS"?\s*[=:]\s*(?:\[[^\]]*)?"\*")/;
const ANY_PRINCIPAL = /\bprincipals?"?\s*[=:{]/i;
// 書かれた以外のすべてを指す書き方。何が残るかは書かれた値から決まらない
const NOT_PRINCIPAL = /\b(?:NotPrincipal|not_principals)"?\s*[=:{]/;
const NOT_RESOURCE = /\b(?:NotResource|not_resources)"?\s*[=:]/;
const NOT_ACTION = /^(?:NotAction|not_actions)/;

/** コードから読める、誰に許可したかの手がかり。文には分けず、コード全体で見る */
function principalHints(code) {
  return { principals: PUBLIC_PRINCIPAL.test(code) ? ['*'] : [], unread: !ANY_PRINCIPAL.test(code) || NOT_PRINCIPAL.test(code) };
}

// 文の区切り（HCL の Action = / actions =、JSON の "Action":）と、コードに書かれた操作・参照
const ACTION_KEY = /\b(?:NotAction|Action|not_actions|actions)"?\s*[=:]/g;
const ACTION_LITERAL = /"([a-z0-9-]+:[A-Za-z0-9*]+)"/g;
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

/** コードを「Action = / actions =」ごとに区切る（文の中は Action が Resource より前に書かれることが多い） */
function statementSegments(text) {
  const starts = [...text.matchAll(ACTION_KEY)].map((m) => m.index);
  return starts.map((start, i) => text.slice(start, starts[i + 1] ?? text.length));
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
  const code = (ctx.sources[owner.address] ?? ctx.sources[stripIndex(owner.address)])?.code ?? '';
  const resolved = refsOf(owner.expressions[attr], ctx.index).filter((a) => isNodeResource(ctx.index.get(a)));
  const prefix = owner.modulePath ? `${owner.modulePath}.` : '';
  const vars = [...new Set((owner.expressions[attr]?.references ?? []).filter((r) => r.startsWith('var.')).map((r) => r.split('.')[1]))];
  const callCode = owner.modulePath ? ctx.sources[owner.modulePath]?.code ?? '' : '';
  const texts = [
    { text: code, prefix },
    ...vars.map((v) => ({ text: attributeText(callCode, v), prefix: parentPrefix(owner.modulePath) })),
  ];
  const segmented = texts.flatMap(({ text, prefix: p }) =>
    statementSegments(text)
      // Deny の文は Action の区切りより前に Effect があって文と結び付けられないので、どの対象も確かとは言わない
      .map((seg) => ({ actions: NOT_ACTION.test(seg) ? [] : [...new Set([...seg.matchAll(ACTION_LITERAL)].map((m) => m[1]))].filter((a) => !a.startsWith('aws:')), seg, p, denies: text.includes('"Deny"') }))
      .filter((st) => st.actions.length || NOT_ACTION.test(st.seg)),
  );
  const hints = principalHints(code);
  if (segmented.length) {
    // 信頼ポリシーのプリンシパル（lambda.amazonaws.com など）は文に関係なくコード全体から拾う
    const principals = [...new Set([...code.matchAll(/([a-z0-9-]+\.amazonaws\.com)/g)].map((m) => m[1])), ...hints.principals];
    /** コード片に書かれた参照を、var も呼び出し側までたどって、ポリシーの式が指しているリソースに当てる */
    const refsIn = (text, p) => [...new Set([...matchTextRefs(text, p, resolved), ...(p === prefix ? matchTextRefs(callArgsOf(text, callCode), parentPrefix(owner.modulePath), resolved) : [])])];
    return segmented.map(({ actions, seg, p, denies }) => ({
      actions,
      resources: refsIn(seg, p),
      certain: denies ? [] : matchTextRefs(arnRefsInResource(seg, (block) => forEachOfBlock(`${p}${block}`, ctx.sources)), p, resolved),
      wildcard: WILDCARD_RESOURCE.test(seg),
      patterned: patternInResource(seg),
      principals,
      unread: hints.unread,
      targetsUnread: NOT_RESOURCE.test(seg),
      sourceArns: denies ? [] : refsIn([...seg.matchAll(SOURCE_ARN_VALUE)].map((m) => m[1]).join('\n'), p),
      source: owner.address,
      estimated: true,
    }));
  }
  return fromWholeCode(owner, attr, ctx, code);
}

/** 文に分けられないときの推定: 参照しているノードと、ソースに書かれた Action / Service をまとめて使う */
function fromWholeCode(owner, attr, ctx, code) {
  const actions = [...new Set([...code.matchAll(/"([a-z0-9-]+:[A-Za-z0-9*]+)"/g)].map((m) => m[1]))].filter((a) => !a.startsWith('aws:'));
  const hints = principalHints(code);
  const principals = [...new Set([...code.matchAll(/([a-z0-9-]+\.amazonaws\.com)/g)].map((m) => m[1])), ...hints.principals];
  const resources = refsOf(owner.expressions[attr], ctx.index).filter((a) => isNodeResource(ctx.index.get(a)));
  const wildcard = /"Resource"\s*:\s*"\*"|Resource\s*=\s*"\*"/.test(code);
  return [{ actions, resources, wildcard, principals, unread: hints.unread, targetsUnread: !resources.length, sourceArns: [], source: owner.address, estimated: true }];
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
  return arr(role.values.inline_policy).flatMap((p, i) => {
    if (valueAt(role, `inline_policy.${i}.policy`) !== UNKNOWN) return fromJson(parseJson(p.policy), ctx, role.address);
    const expressions = { ...role.expressions, policy: arr(role.expressions.inline_policy)[i]?.policy };
    return fromUnknownJson({ ...role, expressions }, 'policy', ctx);
  });
}

/** "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole" → "AWSLambdaBasicExecutionRole" */
export function managedPolicyName(arn) {
  return typeof arn === 'string' && arn.includes(':iam::aws:policy/') ? arn.split('/').at(-1) : null;
}
