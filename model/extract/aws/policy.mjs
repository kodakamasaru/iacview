// IAM ポリシーを、書き方によらず同じ形（statement の配列）にそろえて読む。
//
// 実際のコードでのポリシーの書き方はいくつもあるので、取れるところから順に使う。
//   1. data "aws_iam_policy_document" … configuration の statement（actions は定数、resources は参照）
//   2. plan で値が確定した JSON     … jsonencode / ヒアドキュメント / 確定したポリシードキュメント
//                                       （Resource は ARN の文字列なので、arn.mjs で名前と突き合わせる）
//   3. 値が確定しない JSON          … 式の参照（どのリソースか）と、ソースに書かれた Action の文字列
import { blocksOf, refsOf, refsOfType, sameStack, valueAt, UNKNOWN, stripIndex } from '../plan.mjs';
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

/** 文の Principal が指す、サービス以外の相手（アカウント、ユーザー、ID プロバイダ）。信頼の相手として読む */
function trusteesOf(principal) {
  return [...arr(principal?.AWS), ...arr(principal?.Federated)].filter((p) => p !== '*');
}

/** ポリシードキュメントの principals から読む相手。ID プロバイダの ARN が未確定なら、条件のキーの発行元を使う */
function documentTrustees(st) {
  const issuers = blocksOf(st.condition).flatMap((c) => String(c.variable?.constant_value ?? '').match(/^[a-z0-9.-]+\.[a-z]+(?=:)/) ?? []);
  return blocksOf(st.principals).flatMap((p) => {
    const type = p.type?.constant_value;
    if (type !== 'AWS' && type !== 'Federated') return [];
    return arr(p.identifiers?.constant_value).filter((id) => id !== '*').concat(type === 'Federated' && p.identifiers?.constant_value === undefined ? issuers : []);
  });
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
        trustees: trusteesOf(st.Principal),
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
  const configStatements = blocksOf(doc.expressions.statement).filter((st) => st.effect?.constant_value !== 'Deny').map((st) => ({
    actions: st.actions?.constant_value ?? [],
    resources: [
      ...refsOf(st.resources, ctx.index).filter((a) => !NOT_A_TARGET.has(ctx.index.get(a).type)),
      ...(pending ? arr(st.resources?.constant_value).flatMap((r) => targetsOfArn(r, ctx, doc.address)) : []),
    ],
    wildcard: (st.resources?.constant_value ?? []).includes('*'),
    patterned: (st.resources?.constant_value ?? []).some(isPattern),
    principals: blocksOf(st.principals).flatMap((p) => p.identifiers?.constant_value ?? []),
    trustees: documentTrustees(st),
    unread: pending && (st.not_principals?.length > 0 || blocksOf(st.principals).some((p) => unreadExpr(p.identifiers))),
    targetsUnread: pending && (st.not_resources != null || unreadExpr(st.resources)),
    sourceArns: blocksOf(st.condition).filter((c) => c.variable?.constant_value === 'aws:SourceArn').flatMap((c) => refsOf(c.values, ctx.index)),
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
// Resource の値が変数や local そのもの。ソースからは何を指すか読めない
const RESOURCE_IN_VARIABLE = /\b(?:Resource|resources)"?\s*[=:]\s*\[?\s*(?:var|local|each)\./;
const NOT_ACTION = /^(?:NotAction|not_actions)/;

/** コードから読める、誰に許可したかの手がかり。文には分けず、コード全体で見る */
function principalHints(code) {
  return { principals: PUBLIC_PRINCIPAL.test(code) ? ['*'] : [], unread: !ANY_PRINCIPAL.test(code) || NOT_PRINCIPAL.test(code) };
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

/** at を囲む { } の範囲の文字列。Effect は Action より前にも後にも書ける */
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
  return text.slice(edge(at, -1, '}', '{'), edge(at, 1, '{', '}'));
}

/** コードを「Action = / actions =」ごとに区切る（文の中は Action が Resource より前に書かれることが多い）。Deny の文は許可ではないので読まない */
function statementSegments(text) {
  const starts = [...text.matchAll(ACTION_KEY)].map((m) => m.index);
  return starts.map((start, i) => text.slice(start, starts[i + 1] ?? text.length)).filter((_, i) => !DENY_EFFECT.test(enclosingBlock(text, starts[i])));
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
  const resolved = refsOf(owner.expressions[attr], ctx.index).filter((a) => isNodeResource(ctx.index.get(a)));
  const prefix = owner.modulePath ? `${owner.modulePath}.` : '';
  const vars = [...new Set((owner.expressions[attr]?.references ?? []).filter((r) => r.startsWith('var.')).map((r) => r.split('.')[1]))];
  const callCode = stripComments(owner.modulePath ? ctx.sources[owner.modulePath]?.code ?? '' : '');
  const texts = [
    { text: code, prefix },
    ...vars.map((v) => ({ text: attributeText(callCode, v), prefix: parentPrefix(owner.modulePath) })),
  ];
  // Deny の文に打ち消されるかもしれないので、Deny のあるコードではどの対象も確かとは言わない
  const statements = texts.map(({ text, prefix: p }) => statementSegments(text).map((seg) => ({ actions: actionsOfSegment(seg), seg, p, denies: text.includes('"Deny"') })));
  // 呼び出し側の文の一覧を読めたら、モジュールの中の Action = s.actions はその要素を指す式なので、読めない文にしない
  const fromCaller = statements.slice(1).flat();
  const segmented = [...statements[0].filter((st) => !fromCaller.length || st.actions.length || NOT_ACTION.test(st.seg)), ...fromCaller];
  const hints = principalHints(code);
  if (segmented.length || code.search(ACTION_KEY) >= 0) {
    // 信頼ポリシーのプリンシパル（lambda.amazonaws.com など）は文に関係なくコード全体から拾う
    const principals = [...new Set([...code.matchAll(/([a-z0-9-]+\.amazonaws\.com)/g)].map((m) => m[1])), ...hints.principals];
    /** コード片に書かれた参照を、var も呼び出し側までたどって、ポリシーの式が指しているリソースに当てる */
    const refsIn = (text, p) => [...new Set([...matchTextRefs(text, p, resolved), ...(p === prefix ? matchTextRefs(callArgsOf(text, callCode), parentPrefix(owner.modulePath), resolved) : [])])];
    return segmented.map(({ actions, seg, p, denies }) => {
      const resources = refsIn(seg, p);
      const wildcard = WILDCARD_RESOURCE.test(seg);
      return {
        actions,
        resources,
        certain: denies ? [] : matchTextRefs(arnRefsInResource(seg, (block) => forEachOfBlock(`${p}${block}`, ctx.sources)), p, resolved),
        wildcard,
        patterned: patternInResource(seg),
        principals,
        unread: hints.unread,
        // 図に無い相手（ログや ARN の文字列）を書いた文は、対象が読めないのとは違う。操作も読めなければ、残すために対象も読めないとする
        targetsUnread: NOT_RESOURCE.test(seg) || (!resources.length && !wildcard && (!actions.length || RESOURCE_IN_VARIABLE.test(seg))),
        sourceArns: denies ? [] : refsIn([...seg.matchAll(SOURCE_ARN_VALUE)].map((m) => m[1]).join('\n'), p),
        source: owner.address,
        estimated: true,
      };
    });
  }
  return fromWholeCode(owner, attr, ctx, code);
}

/** 文に分けられないときの推定: 参照しているノードと、ソースに書かれた Action / Service をまとめて使う */
function fromWholeCode(owner, attr, ctx, code) {
  const actions = [...new Set([...code.matchAll(ACTION_LITERAL)].map((m) => m[1]))].filter((a) => !a.startsWith('aws:'));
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
