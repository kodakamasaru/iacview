// 入口（CloudFormation）: ポリシーの文書を、Terraform で書いたときと同じ読み方に載せる。
//   すべて確定する文書 : jsonencode と同じ JSON の文字列
//   参照を含む文書     : data "aws_iam_policy_document" と同じ形。文ごとの Resource の参照をそのまま渡す
//                       確定する Resource だけの文は source_policy_documents に入れ、名前の突き合わせで読ませる
//   読めない部分       : 参照でも相手が決まらない値（既定値の無いパラメータ、決まらない Fn::If）。
//                       定数も参照も無い式にして、aws/policy.mjs の未読と範囲 unknown の経路に渡す
import { principalsOf } from '../../aws/policy.mjs';
import { Expr, jsonOf, knownExpr, plain, summarize, unknownExpr } from './intrinsics.mjs';

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const needsReference = (tree) => tree instanceof Expr && !tree.known && tree.refs.length > 0;
const isOpen = (tree) => summarize(tree).open;

const UNREAD = Object.freeze({ references: [] });
const UNREAD_STATEMENT = Object.freeze({ actions: UNREAD, resources: UNREAD, principals: [{ identifiers: UNREAD }], condition: [] });

/** Condition の aws:SourceArn の値（aws/policy.mjs の読み方と同じキー） */
function sourceArns(condition) {
  if (condition == null || typeof condition !== 'object') return [];
  return Object.values(condition).flatMap((byKey) =>
    Object.entries(byKey ?? {}).filter(([key]) => key.toLowerCase() === 'aws:sourcearn').flatMap(([, value]) => arr(value)),
  );
}

// Principal が読めても、読めない Condition が付けば、誰に許可したかは決まらない
const principalUnread = (statement) => statement.NotPrincipal != null || isOpen(statement.Principal) || isOpen(statement.Condition);
const actionUnread = (statement) => statement.NotAction != null || isOpen(statement.Action);

function structural(statement, resources, conditionArns) {
  const refs = [...new Set(resources.flatMap((r) => summarize(r).refs))];
  const excluded = arr(statement.NotResource);
  return {
    actions: actionUnread(statement) ? UNREAD : { constant_value: arr(plain(statement.Action)) },
    ...(statement.NotAction != null && !isOpen(statement.NotAction) ? { not_actions: { constant_value: arr(plain(statement.NotAction)) } } : {}),
    resources: statement.NotResource != null ? UNREAD : { references: refs, constant_value: plain(resources) },
    ...(excluded.length ? { not_resources: { references: [...new Set(excluded.flatMap((r) => summarize(r).refs))], constant_value: plain(excluded).filter((r) => typeof r === 'string') } } : {}),
    principals: [{ identifiers: principalUnread(statement) ? UNREAD : { constant_value: principalsOf(plain(statement.Principal)) } }],
    condition: conditionArns.length ? [{ variable: { constant_value: 'aws:SourceArn' }, values: { references: [...new Set(conditionArns.flatMap((a) => a.refs))] } }] : [],
  };
}

function split(statement) {
  if (statement instanceof Expr || isOpen(statement.Effect)) return { referenced: [UNREAD_STATEMENT] };
  if (plain(statement.Effect) === 'Deny') return { literal: statement };
  const resources = arr(statement.Resource);
  const conditionArns = sourceArns(statement.Condition).filter(needsReference);
  // 読める Resource は残し、読めない Resource は「対象が読めない文」を別に足す
  const read = resources.filter((r) => needsReference(r) || !isOpen(r));
  const openTargets = resources.some(isOpen) ? [{ ...structural(statement, [], conditionArns), resources: UNREAD }] : [];
  // 呼び出し元の条件を落とすと誰にでも許可したことになるので、文の全体を参照の形にする
  if (conditionArns.length || principalUnread(statement) || actionUnread(statement) || statement.NotResource != null) {
    return { referenced: [...(read.length || !openTargets.length ? [structural(statement, read, conditionArns)] : []), ...openTargets] };
  }
  const referenced = read.filter(needsReference);
  const rest = read.filter((r) => !needsReference(r));
  if (!referenced.length && !openTargets.length) return { literal: statement };
  return { referenced: [...(referenced.length ? [structural(statement, referenced, [])] : []), ...openTargets], ...(rest.length ? { literal: { ...statement, Resource: rest } } : {}) };
}

/**
 * @param {object} doc 評価済みのポリシーの文書
 * @param {string} name 文書のデータソースの名前
 * @param {(resource: object) => string} addData データソースを足し、参照のアドレスを返す
 * @returns {Expr|string} 属性の値
 */
export function policyAttribute(doc, name, addData) {
  const { known, secret } = summarize(doc);
  if (doc == null || typeof doc !== 'object' || (doc instanceof Expr && !doc.open && doc.refs.length) || known) return jsonOf(doc);
  const parts = (doc instanceof Expr ? [doc] : arr(doc.Statement)).map(split);
  const statement = parts.flatMap((p) => p.referenced ?? []);
  const literal = parts.flatMap((p) => (p.literal ? [p.literal] : []));
  if (!statement.length) return secret ? knownExpr(JSON.stringify(plain(doc)), [], true) : jsonOf(plain(doc));
  const reference = addData({
    type: 'aws_iam_policy_document',
    name,
    mode: 'data',
    values: { source_policy_documents: [JSON.stringify(plain({ ...(doc instanceof Expr ? {} : doc), Statement: literal }))] },
    unknown: { json: true },
    ...(secret ? { sensitive: { source_policy_documents: [true] } } : {}),
    expressions: { statement },
  });
  return unknownExpr([`${reference}.json`]);
}
