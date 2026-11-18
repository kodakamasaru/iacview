// 入口（Pulumi）: 入力の値と propertyDependencies から、configuration の式を作る。
// propertyDependencies はトップの属性ごとにしか分からないので、ネストしたブロックの中のどこで使っているかは
// 値に書かれた ID や ARN で決める。値が未確定なら未確定の葉に付ける。
// dependencies は属性が分からない（dependsOn も入る）ので使わない。
import { SENSITIVE } from '../../sensitive.mjs';
import { UNKNOWN } from './values.mjs';

const MIN_MENTION_LENGTH = 6;
const PRIMARY_ATTRS = Object.freeze(['id', 'arn', 'name']);

const isBlocks = (value) => Array.isArray(value) && value.length > 0 && value.every((v) => v != null && typeof v === 'object' && !Array.isArray(v));

const isUnread = (value) => value === UNKNOWN || value === SENSITIVE;

/** 値の木を式の木にする。葉は { constant_value } で、未確定や秘密の葉は { references: [] } */
function expressionOf(value) {
  if (isUnread(value)) return { references: [], unknownLeaf: true };
  if (isBlocks(value)) return value.map((block) => Object.fromEntries(Object.entries(block).map(([k, v]) => [k, expressionOf(v)])));
  if (Array.isArray(value) && value.some(isUnread)) return { references: [], unknownLeaf: true, constant_value: value.filter((v) => !isUnread(v)) };
  return { constant_value: value, references: [] };
}

const isLeaf = (expr) => 'constant_value' in expr || 'unknownLeaf' in expr;

function leavesOf(expr) {
  if (Array.isArray(expr)) return expr.flatMap(leavesOf);
  return isLeaf(expr) ? [expr] : Object.values(expr).flatMap(leavesOf);
}

/** 文字列が相手の値を 1 語として含むか */
const mentions = (text, value) => {
  const at = text.indexOf(value);
  return at >= 0 && !/[\w-]/.test(text[at - 1] ?? '') && !/[\w-]/.test(text[at + value.length] ?? '');
};

const leafText = (leaf) => (leaf.constant_value == null ? '' : JSON.stringify(leaf.constant_value));

/** 相手を指している葉。ID、ARN、名前で探し、無ければほかの属性の値で探す */
function leavesNaming(leaves, target) {
  const strings = Object.entries(target.values).filter(([, v]) => typeof v === 'string' && v.length >= MIN_MENTION_LENGTH);
  const primary = strings.filter(([k]) => PRIMARY_ATTRS.includes(k));
  const among = (list) => leaves.filter((leaf) => list.some(([, v]) => mentions(leafText(leaf), v)));
  const found = among(primary);
  return found.length ? found : among(strings);
}

function wire(expr, targets) {
  const leaves = leavesOf(expr);
  const unknown = leaves.filter((leaf) => leaf.unknownLeaf);
  targets.forEach((target) => {
    const named = leavesNaming(leaves, target);
    const chosen = named.length ? named : unknown.length ? unknown : leaves.slice(0, 1);
    chosen.forEach((leaf) => leaf.references.push(target.address));
  });
  return expr;
}

/** 目印と、空の references を落とす */
function tidy(expr) {
  if (Array.isArray(expr)) return expr.map(tidy);
  if (isLeaf(expr)) {
    const { unknownLeaf, references, ...rest } = expr;
    return unknownLeaf || references.length ? { ...rest, references } : rest;
  }
  return Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, tidy(v)]));
}

/**
 * @param {object} inputs 入力の属性（Terraform の名前）
 * @param {Record<string, Array<{ address: string, values: object }>>} targetsOf 属性ごとの、依存しているリソース
 */
export function expressionsOf(inputs, targetsOf) {
  const attrs = new Set([...Object.keys(inputs), ...Object.keys(targetsOf)]);
  return Object.fromEntries(
    [...attrs].map((attr) => {
      const targets = targetsOf[attr] ?? [];
      const expr = expressionOf(inputs[attr]);
      // 値に葉が無いときは、属性全体の参照にする
      if (!leavesOf(expr).length || !(attr in inputs)) return [attr, { references: targets.map((t) => t.address) }];
      return [attr, tidy(wire(expr, targets))];
    }),
  );
}

/** プロバイダの設定の式。参照は持たない */
export const constantExpressions = (attrs) => expressionsOf(attrs, {});
