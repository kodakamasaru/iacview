// 入口（CloudFormation）: 組み込み関数を評価する。結果は値の木で、確定しない部分や参照を持つ部分が Expr になる。
//   確定する値      : そのままの値（参照から来た値は Expr に参照を添える）
//   確定しない値    : plan の unknown と同じ。Expr の known が false
//   open           : 確定しないうえに、参照でも相手が決まらない値（既定値の無いパラメータ、決まらない Fn::If など）
//   inferred       : 名前の部分一致で選んだ値。参照の関係は推定になる
// 参照は生成された中間形のアドレス（<種類>.<論理 ID>.<属性>。別のスタックなら module.<名前>. が付く）で持つ。

/** 文字列の中で、確定しない部分の印。ARN の照合で 1 文字に合うだけなので、名前にはほぼ合わない */
export const UNKNOWN_TEXT = '?';

export class Expr {
  constructor({ value, known, refs = [], text, secret = false, open = !known && refs.length === 0, inferred = false }) {
    Object.assign(this, { value, known, refs, secret, open, inferred, text: text ?? (known ? String(value) : UNKNOWN_TEXT) });
  }
}

export const knownExpr = (value, refs = [], secret = false) => new Expr({ value, known: true, refs, secret });
export const unknownExpr = (refs = [], text = UNKNOWN_TEXT, secret = false) => new Expr({ known: false, refs, text, secret });
/** デプロイ先で決まるだけの値（リージョン、アカウント）。確定しないが、何にでもなるわけではない */
export const deployedExpr = () => new Expr({ known: false, open: false });

/** AWS::NoValue。属性や要素ごと消す */
export const NO_VALUE = Symbol('NoValue');

const isObject = (v) => v != null && typeof v === 'object' && !(v instanceof Expr);

/** 木の全体の状態 */
export function summarize(tree) {
  if (tree instanceof Expr) return { known: tree.known, refs: tree.refs, secret: tree.secret, open: tree.open, inferred: tree.inferred };
  if (!isObject(tree)) return { known: true, refs: [], secret: false, open: false, inferred: false };
  const parts = Object.values(tree).map(summarize);
  return {
    known: parts.every((p) => p.known),
    refs: [...new Set(parts.flatMap((p) => p.refs))],
    secret: parts.some((p) => p.secret),
    open: parts.some((p) => p.open),
    inferred: parts.some((p) => p.inferred),
  };
}

/** 木の全体に伏せる印を付ける。リストの要素にも付く */
export function secretly(tree) {
  if (tree instanceof Expr) return new Expr({ ...tree, secret: true, text: tree.known ? tree.text : UNKNOWN_TEXT });
  if (Array.isArray(tree)) return tree.map(secretly);
  if (isObject(tree)) return Object.fromEntries(Object.entries(tree).map(([k, v]) => [k, secretly(v)]));
  return typeof tree === 'symbol' ? tree : knownExpr(tree, [], true);
}

/** 木の状態を引き継いだ、確定しない値。伏せる値の断片は text に残さない */
const unknownOf = ({ refs, secret, open, inferred }, text = UNKNOWN_TEXT) => new Expr({ known: false, refs, secret, open, inferred, text: secret ? UNKNOWN_TEXT : text });

/** 木から Expr を取り除く。確定しない値は UNKNOWN_TEXT を含む文字列になる */
export function plain(tree) {
  if (tree instanceof Expr) return tree.known ? tree.value : tree.text;
  if (Array.isArray(tree)) return tree.map(plain);
  return isObject(tree) ? Object.fromEntries(Object.entries(tree).map(([k, v]) => [k, plain(v)])) : tree;
}

/** 木を JSON の文字列の式にする（jsonencode と同じ）。文字列はそのまま */
export function jsonOf(tree) {
  if (typeof tree === 'string' || tree instanceof Expr) return tree;
  const state = summarize(tree);
  return state.known ? new Expr({ ...state, value: JSON.stringify(plain(tree)) }) : unknownOf(state);
}

/** 文字列のつなぎ合わせ */
export function concat(parts) {
  const state = summarize(parts);
  const text = parts.map((p) => (p instanceof Expr ? p.text : String(p))).join('');
  if (!state.known) return unknownOf(state, text);
  return state.refs.length || state.secret || state.inferred ? new Expr({ ...state, value: text }) : text;
}

/** 確定した値から派生した値。参照と伏せる印を引き継ぐ */
const derived = (from, value) => (from instanceof Expr ? new Expr({ ...from, value, text: undefined }) : value);

function listItems(value) {
  if (value instanceof Expr && value.known && Array.isArray(value.value)) return value.value.map((item) => derived(value, item));
  return value;
}

/** 読めない計算の結果 */
function unknownFrom(...trees) {
  const state = summarize(trees);
  return unknownOf({ ...state, open: state.open || !state.refs.length });
}

function join([delimiter, list], stack) {
  const items = listItems(evaluate(list, stack));
  if (!Array.isArray(items)) return unknownFrom(items);
  const separator = String(evaluate(delimiter, stack));
  return concat(items.flatMap((item, i) => (i ? [separator, item] : [item])));
}

function select([index, list], stack) {
  const i = evaluate(index, stack);
  const items = listItems(evaluate(list, stack));
  const position = Number(i instanceof Expr ? i.value : i);
  if (!Array.isArray(items) || !Number.isInteger(position)) return unknownFrom(i, items);
  return items[position] ?? unknownExpr();
}

function split([delimiter, source], stack) {
  const text = evaluate(source, stack);
  const value = text instanceof Expr ? text.value : text;
  if (typeof value !== 'string') return unknownFrom(text);
  return value.split(delimiter).map((part) => derived(text, part));
}

function findInMap([map, first, second, ...rest], stack) {
  const keys = [map, first, second].map((k) => evaluate(k, stack));
  if (keys.some((k) => k instanceof Expr && !k.known)) return unknownFrom(...keys);
  const [m, a, b] = keys.map((k) => (k instanceof Expr ? k.value : k));
  const found = stack.mappings?.[m]?.[a]?.[b] ?? rest[0]?.DefaultValue;
  if (found === undefined) return unknownExpr();
  const value = evaluate(found, stack);
  return summarize(keys).secret ? secretly(value) : value;
}

/** ${名前} と ${論理 ID.属性} を埋める。${!x} は ${x} という文字列 */
function sub(argument, stack) {
  const [template, variables = {}] = Array.isArray(argument) ? argument : [argument];
  if (typeof template !== 'string') return unknownFrom(evaluate(template, stack));
  const local = evaluate(variables, stack);
  const parts = template.split(/(\$\{[^}]+\})/).filter((part) => part !== '').map((part) => {
    const name = part.match(/^\$\{(.+)\}$/)?.[1];
    if (!name) return part;
    if (name.startsWith('!')) return `\${${name.slice(1)}}`;
    if (name in local) return local[name];
    const dot = name.indexOf('.');
    return dot > 0 ? stack.attribute(name.slice(0, dot), name.slice(dot + 1)) : reference(name, stack);
  });
  return concat(parts);
}

function reference(name, stack) {
  if (name.startsWith('AWS::')) return stack.pseudo(name);
  return stack.hasParameter(name) ? stack.parameter(name) : stack.reference(name);
}

function getAtt(argument, stack) {
  const [id, ...rest] = Array.isArray(argument) ? argument : String(argument).split('.');
  const attribute = rest.map((part) => evaluate(part, stack)).join('.');
  return stack.attribute(id, attribute);
}

function importValue(name, stack) {
  const key = evaluate(name, stack);
  return key instanceof Expr ? (key.known ? stack.importValue(key.value) : unknownFrom(key)) : stack.importValue(key);
}

function ifBranch([condition, whenTrue, whenFalse], stack) {
  const state = stack.condition(condition);
  if (state !== null) return evaluate(state ? whenTrue : whenFalse, stack);
  // 条件が決まらなければ、どちらの参照もありうる。参照でない枝があれば、値は読めない
  const branches = [evaluate(whenTrue, stack), evaluate(whenFalse, stack)];
  const isReference = (branch) => branch instanceof Expr && branch.refs.length > 0 && !branch.open;
  return unknownOf({ ...summarize(branches), open: !branches.every(isReference) });
}

const INTRINSICS = Object.freeze({
  Ref: reference,
  'Fn::GetAtt': getAtt,
  'Fn::Sub': sub,
  'Fn::Join': join,
  'Fn::Select': select,
  'Fn::Split': split,
  'Fn::If': ifBranch,
  'Fn::FindInMap': findInMap,
  'Fn::ImportValue': importValue,
  'Fn::Base64': evaluate,
  'Fn::ToJsonString': (value, stack) => jsonOf(evaluate(value, stack)),
  'Fn::Length': (value, stack) => {
    const items = listItems(evaluate(value, stack));
    if (!Array.isArray(items)) return unknownFrom(items);
    return summarize(items).secret ? knownExpr(items.length, [], true) : items.length;
  },
});

export function evaluate(node, stack) {
  if (typeof node === 'string') return node.includes('{{resolve:') ? unknownExpr() : node;
  if (Array.isArray(node)) return node.map((item) => evaluate(item, stack)).filter((item) => item !== NO_VALUE);
  if (node == null || typeof node !== 'object') return node;
  const keys = Object.keys(node);
  const intrinsic = keys.length === 1 && (keys[0] === 'Ref' || keys[0].startsWith('Fn::')) ? keys[0] : null;
  if (intrinsic) return INTRINSICS[intrinsic]?.(node[intrinsic], stack) ?? unknownFrom(evaluate(node[intrinsic], stack));
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, evaluate(v, stack)]).filter(([, v]) => v !== NO_VALUE));
}

const valueOf = (v) => (v instanceof Expr ? v.value : v);
const allOf = (states) => (states.includes(false) ? false : states.includes(null) ? null : true);
const anyOf = (states) => (states.includes(true) ? true : states.includes(null) ? null : false);

/** 条件の式。true / false / null（読めない）。条件の名前は stack.condition が解決する */
export function conditionValue(node, stack) {
  if (typeof node === 'boolean') return node;
  if (typeof node === 'string') return node === 'true' ? true : node === 'false' ? false : stack.condition(node);
  const [key, argument] = Object.entries(node ?? {})[0] ?? [];
  if (key === 'Condition') return stack.condition(argument);
  if (key === 'Fn::Not') {
    const state = conditionValue(argument[0], stack);
    return state === null ? null : !state;
  }
  if (key === 'Fn::And') return allOf(argument.map((c) => conditionValue(c, stack)));
  if (key === 'Fn::Or') return anyOf(argument.map((c) => conditionValue(c, stack)));
  if (key === 'Fn::Equals') {
    const [a, b] = argument.map((v) => evaluate(v, stack));
    if (!summarize([a, b]).known) return null;
    return JSON.stringify(plain(a)) === JSON.stringify(plain(b));
  }
  if (key === 'Fn::Contains') {
    const [list, item] = argument.map((v) => evaluate(v, stack));
    return summarize([list, item]).known && Array.isArray(valueOf(list)) ? valueOf(list).includes(valueOf(item)) : null;
  }
  return null;
}
