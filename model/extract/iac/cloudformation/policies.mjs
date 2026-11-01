// 入口（CloudFormation）: ポリシーの文書を、Terraform で書いたときと同じ読み方に載せる。
//   すべて確定する文書 : jsonencode と同じ JSON の文字列
//   参照を含む文書     : data "aws_iam_policy_document" と同じ形。文ごとの Resource の参照をそのまま渡す
//                       確定する Resource だけの文は json に入れ、名前の突き合わせで読ませる
import { Expr, jsonOf, plain, summarize, unknownExpr } from './intrinsics.mjs';

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const needsReference = (tree) => tree instanceof Expr && !tree.known && tree.refs.length > 0;

/** Condition の aws:SourceArn の値（aws/policy.mjs の読み方と同じキー） */
function sourceArns(condition) {
  if (condition == null || typeof condition !== 'object') return [];
  return Object.values(condition).flatMap((byKey) =>
    Object.entries(byKey ?? {}).filter(([key]) => key.toLowerCase() === 'aws:sourcearn').flatMap(([, value]) => arr(value)),
  );
}

function principalsOf(principal) {
  const text = plain(principal);
  return arr(text?.Service).concat(text === '*' || text?.AWS === '*' ? ['*'] : []);
}

function structural(statement, resources, conditionArns) {
  const refs = [...new Set(resources.flatMap((r) => summarize(r).refs))];
  return {
    actions: { constant_value: arr(plain(statement.Action)) },
    resources: { references: refs, constant_value: plain(resources) },
    principals: [{ identifiers: { constant_value: principalsOf(statement.Principal) } }],
    condition: conditionArns.length ? [{ variable: { constant_value: 'aws:SourceArn' }, values: { references: [...new Set(conditionArns.flatMap((a) => a.refs))] } }] : [],
  };
}

function split(statement) {
  const resources = arr(statement.Resource);
  const conditionArns = sourceArns(statement.Condition).filter(needsReference);
  if (plain(statement.Effect) === 'Deny') return { literal: statement };
  // 呼び出し元の条件を落とすと誰にでも許可したことになるので、文の全体を参照の形にする
  if (conditionArns.length) return { referenced: structural(statement, resources, conditionArns) };
  const referenced = resources.filter(needsReference);
  if (!referenced.length) return { literal: statement };
  const rest = resources.filter((r) => !needsReference(r));
  return { referenced: structural(statement, referenced, []), ...(rest.length ? { literal: { ...statement, Resource: rest } } : {}) };
}

/**
 * @param {object} doc 評価済みのポリシーの文書
 * @param {string} name 文書のデータソースの名前
 * @param {(resource: object) => string} addData データソースを足し、参照のアドレスを返す
 * @returns {Expr|string} 属性の値
 */
export function policyAttribute(doc, name, addData) {
  if (doc == null || typeof doc !== 'object' || doc instanceof Expr || summarize(doc).known) return jsonOf(doc);
  const parts = arr(doc.Statement).map(split);
  const statement = parts.flatMap((p) => (p.referenced ? [p.referenced] : []));
  const literal = parts.flatMap((p) => (p.literal ? [p.literal] : []));
  if (!statement.length) return jsonOf(plain(doc));
  const reference = addData({
    type: 'aws_iam_policy_document',
    name,
    mode: 'data',
    values: { json: JSON.stringify(plain({ ...doc, Statement: literal })) },
    expressions: { statement },
  });
  return unknownExpr([`${reference}.json`]);
}
