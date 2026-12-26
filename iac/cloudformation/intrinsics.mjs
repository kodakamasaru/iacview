// https://github.com/awsdocs/iam-user-guide/blob/main/doc_source/reference_policies_elements_resource.md
const ARN_ONE_CHARACTER_WILDCARD = '?';
export const UNKNOWN_PART = ARN_ONE_CHARACTER_WILDCARD;

export class Expr {
  constructor({ value, known, refs = [], text, secret = false, open = !known && refs.length === 0, inferred = false }) {
    Object.assign(this, { value, known, refs, secret, open, inferred, text: text ?? (known ? String(value) : UNKNOWN_PART) });
  }
}

export const knownExpr = (value, refs = [], secret = false) => new Expr({ value, known: true, refs, secret });
export const unknownExpr = (refs = [], text = UNKNOWN_PART, secret = false) => new Expr({ known: false, refs, text, secret });
export const deployedExpr = () => new Expr({ known: false, open: false });

export const NO_VALUE = Symbol('NoValue');

const isObject = (v) => v != null && typeof v === 'object' && !(v instanceof Expr);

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

export function secretly(tree) {
  if (tree instanceof Expr) return new Expr({ ...tree, secret: true, text: tree.known ? tree.text : UNKNOWN_PART });
  if (Array.isArray(tree)) return tree.map(secretly);
  if (isObject(tree)) return Object.fromEntries(Object.entries(tree).map(([k, v]) => [k, secretly(v)]));
  return typeof tree === 'symbol' ? tree : knownExpr(tree, [], true);
}

const unknownOf = ({ refs, secret, open, inferred }, text = UNKNOWN_PART) => new Expr({ known: false, refs, secret, open, inferred, text: secret ? UNKNOWN_PART : text });

export function plain(tree) {
  if (tree instanceof Expr) return tree.known ? plain(tree.value) : tree.text;
  if (Array.isArray(tree)) return tree.map(plain);
  return isObject(tree) ? Object.fromEntries(Object.entries(tree).map(([k, v]) => [k, plain(v)])) : tree;
}

export function jsonOf(tree) {
  if (typeof tree === 'string' || tree instanceof Expr) return tree;
  const state = summarize(tree);
  return state.known ? new Expr({ ...state, value: JSON.stringify(plain(tree)) }) : unknownOf(state);
}

export function concat(parts) {
  const state = summarize(parts);
  const text = parts.map((p) => (p instanceof Expr ? p.text : String(p))).join('');
  if (!state.known) return unknownOf(state, text);
  return state.refs.length || state.secret || state.inferred ? new Expr({ ...state, value: text }) : text;
}

const derived = (from, value) => (from instanceof Expr ? new Expr({ ...from, value, text: undefined }) : value);

function listItems(value) {
  if (value instanceof Expr && value.known && Array.isArray(value.value)) return value.value.map((item) => derived(value, item));
  return value;
}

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
