// 入口（ARM）: テンプレートの式を読む。確定する値は定数に、読めない値は Open（plan の unknown と同じ扱い）にする。
// Open は「値は読めないが、どのリソースを指すか」を持つ。resourceId は Ref、reference は参照先を持つ Open になる。

/** 値は未確定。text は同じ式を同じものと見なすための文字列、refs は指しているリソース */
export class Open {
  constructor(text, refs = []) {
    this.text = text;
    this.refs = refs;
  }
}

/** リソースの ID。scope は 'tenant' / 'subscription' / リソースグループの名前（'' はデプロイ先） */
export class Ref extends Open {
  constructor(type, names, scope) {
    super(`/${scope}/providers/${type.split('/').flatMap((part, i) => (i === 0 ? [part] : [part, names[i - 1]])).join('/')}`);
    this.refs = [this];
    this.type = type;
    this.names = names;
    this.scope = scope;
  }
}

/** 値は確定していて、リソースも指している。親の名前を書く属性など */
export class Named extends Open {
  constructor(value, ref) {
    super(String(value), [ref]);
    this.value = value;
  }
}

/** reference() の結果。読める属性だけを引き継ぎ、ほかは参照先を持つ Open として残す */
export class Reference extends Open {
  constructor(target, path = [], outputs = undefined) {
    super(`reference(${target.text})${path.map((p) => `.${p}`).join('')}`, [target]);
    this.target = target;
    this.path = path;
    this.outputs = outputs;
  }
}

/** 書かれていない値に補った既定。Terraform の computed と同じで、値はあるが式は無い */
export class Default {
  constructor(value) {
    this.value = value;
  }
}

export const isOpen = (value) => value instanceof Open;
/** 指す先が決まっている値か。if の片方のように候補を持つだけの Open は、指しているとは言えない */
export const pointsAt = (value) => value instanceof Ref || value instanceof Reference;
export const SUBSCRIPTION = new Ref('Microsoft.Subscription/subscriptions', ['deployment'], 'tenant');
export const refsOf = (value) => {
  if (isOpen(value)) return value.refs;
  if (Array.isArray(value)) return value.flatMap(refsOf);
  return value && typeof value === 'object' ? Object.values(value).flatMap(refsOf) : [];
};
const containsOpen = (value) => isOpen(value) || (Array.isArray(value) ? value.some(containsOpen) : Boolean(value) && typeof value === 'object' && Object.values(value).some(containsOpen));
const textOf = (value) => (isOpen(value) ? value.text : typeof value === 'string' ? value : JSON.stringify(value));

// ---------- 上限 ----------

// ARM の range の上限
const MAX_RANGE = 10000;
// 1 つのテンプレートの評価の回数と、1 つの値の大きさ（要素の数と文字数）の上限。超えた分は未確定にする
const MAX_STEPS = 3000000;
const MAX_VALUE_SIZE = 1000000;

const sizes = new WeakMap();

/** 値の大きさ。同じ配列を何度も含む値でも、中身を 1 回しか数えないので速い */
function sizeOf(value) {
  if (typeof value === 'string') return value.length;
  if (isOpen(value)) return value.text.length;
  if (value === null || typeof value !== 'object') return 1;
  if (!sizes.has(value)) sizes.set(value, Object.values(value).reduce((total, item) => total + sizeOf(item), 1));
  return sizes.get(value);
}

/** 評価を 1 回数える。超えたら、式を読めなかったものとして evaluateText まで戻す */
function spend(ctx) {
  if (!ctx.state) return;
  ctx.state.steps += 1;
  if (ctx.state.steps === MAX_STEPS + 1) ctx.state.notes.push('評価の上限超えのテンプレート');
  if (ctx.state.steps > MAX_STEPS) throw new Error('評価の上限超え');
}

function overLimit(name, ctx) {
  ctx.state?.notes.push(`上限超えの値: ${name}`);
  return new Open(`${name}()`);
}

const limited = (value, name, ctx) => (sizeOf(value) <= MAX_VALUE_SIZE ? value : overLimit(name, ctx));

// ---------- 構文 ----------

const TOKEN = /\s*(?:'((?:[^']|'')*)'|(-?\d+(?![\w.]))|([A-Za-z_$][\w$]*)|([()[\],.]))/y;

function tokenize(text) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const start = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) {
      if (!text.slice(start).trim()) break;
      throw new Error(`読めない式: ${text}`);
    }
    if (m[1] !== undefined) tokens.push({ kind: 'text', value: m[1].replaceAll("''", "'") });
    else if (m[2] !== undefined) tokens.push({ kind: 'number', value: Number(m[2]) });
    else if (m[3] !== undefined) tokens.push({ kind: 'name', value: m[3] });
    else tokens.push({ kind: m[4] });
  }
  return tokens;
}

/** 式 := 呼び出し (.名前 | [式])*  の形を木にする */
function parse(text) {
  const tokens = tokenize(text);
  let at = 0;
  const peek = () => tokens[at]?.kind;
  const take = (kind) => {
    if (peek() !== kind) throw new Error(`読めない式: ${text}`);
    return tokens[at++];
  };
  const call = () => {
    let name = take('name').value;
    if (peek() === '.') {
      take('.');
      name = `${name}.${take('name').value}`;
    }
    take('(');
    const args = [];
    while (peek() !== ')') {
      args.push(expression());
      if (peek() === ',') take(',');
    }
    take(')');
    return { kind: 'call', name, args };
  };
  const primary = () => {
    if (peek() === 'text' || peek() === 'number') return { kind: 'literal', value: tokens[at++].value };
    return call();
  };
  const expression = () => {
    let node = primary();
    while (peek() === '.' || peek() === '[') {
      if (take(peek()).kind === '.') node = { kind: 'member', of: node, key: { kind: 'literal', value: take('name').value } };
      else {
        node = { kind: 'member', of: node, key: expression() };
        take(']');
      }
    }
    return node;
  };
  const node = expression();
  if (at !== tokens.length) throw new Error(`読めない式: ${text}`);
  return node;
}

// ---------- 関数 ----------

const lower = (s) => s.toLowerCase();

/** 引数がすべて確定していれば計算する。1 つでも未確定なら、結果も未確定で、参照を引き継ぐ */
const pure = (name, compute) => (args) => {
  if (args.some(containsOpen)) return new Open(`${name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);
  return compute(...args);
};

/** 入れ物を扱う関数。中身に未確定があっても、入れ物の形は読める */
const shallow = (name, compute) => (args) => {
  if (args.some(isOpen)) return new Open(`${name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);
  return compute(...args);
};

function looseEquals(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return lower(a) === lower(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 未確定を含む文字列の連結。'/subnets/web' を足した ID も、文字列として後で読める */
function joinText(parts) {
  if (!parts.some(isOpen)) return parts.join('');
  return new Open(parts.map(textOf).join(''), [...new Set(parts.flatMap(refsOf))]);
}

function formatText(template, args) {
  const parts = String(template).split(/(\{\d+(?:[,:][^}]*)?\})/);
  return joinText(parts.map((part) => {
    const m = part.match(/^\{(\d+)/);
    return m ? args[Number(m[1])] ?? '' : part.replaceAll('{{', '{').replaceAll('}}', '}');
  }));
}

function ifValue([condition, yes, no]) {
  if (!isOpen(condition)) return condition ? yes : no;
  return new Open(`if(${textOf(condition)},${textOf(yes)},${textOf(no)})`.replaceAll('/', '|'), [...new Set([...refsOf(condition), ...refsOf(yes), ...refsOf(no)])]);
}

function concatValues(args) {
  if (Array.isArray(args[0])) return args.flat();
  return joinText(args);
}

/** 木を引数の順に、途中で未確定になっても参照を保つ形で辿る */
function member(value, key) {
  if (value instanceof Reference) {
    if (isOpen(key)) return new Open(`${value.text}[${key.text}]`, value.refs);
    if (value.outputs && key === 'outputs') return value.outputs();
    return new Reference(value.target, [...value.path, key]);
  }
  if (isOpen(value)) return new Open(`${value.text}.${textOf(key)}`, [...value.refs, ...(isOpen(key) ? key.refs : [])]);
  if (isOpen(key)) return new Open(`${textOf(value)}[${key.text}]`, [...refsOf(value), ...key.refs]);
  if (Array.isArray(value)) return value[key];
  if (value && typeof value === 'object') {
    const found = Object.keys(value).find((k) => lower(k) === lower(String(key)));
    return found === undefined ? undefined : value[found];
  }
  return undefined;
}

const parseScopeArgs = (args) => {
  const typeAt = args.findIndex((a) => typeof a === 'string' && /^[\w.]+\/[\w/.-]+$/.test(a));
  return typeAt < 0 ? null : { before: args.slice(0, typeAt), type: args[typeAt], names: args.slice(typeAt + 1) };
};

const nameText = (name) => (isOpen(name) ? name.text : String(name));

/** resourceId の仲間。先頭の引数はサブスクリプションとリソースグループ */
function idFunction(scopeOf) {
  return (args, ctx) => {
    const parsed = parseScopeArgs(args);
    if (!parsed) return new Open(`resourceId(${args.map(textOf).join(',')})`.replaceAll('/', '|'), args.flatMap(refsOf));
    return new Ref(parsed.type, parsed.names.map(nameText), scopeOf(parsed.before, ctx, parsed.type));
  };
}

function groupOfArgs(before, ctx) {
  if (!before.length) return ctx.scope;
  return nameText(before.at(-1));
}

/** 別の実体の下に付くリソースの ID */
function extensionId([base, ...rest], ctx) {
  const parsed = parseScopeArgs(rest);
  if (!parsed) return new Open(`extensionResourceId(${textOf(base)})`.replaceAll('/', '|'), refsOf(base));
  return new Ref(parsed.type, parsed.names.map(nameText), ctx.scope);
}

function lambdaCall(fn, item, ctx) {
  return evaluateNode(fn.body, { ...ctx, lambda: { ...ctx.lambda, [fn.name]: item } });
}

const LAZY = Object.freeze({
  lambda: (nodes, ctx) => ({ lambda: true, name: evaluateNode(nodes[0], ctx), body: nodes.at(-1), ctx }),
});

const FUNCTIONS = Object.freeze({
  // 文字列
  concat: concatValues,
  format: ([template, ...args]) => (isOpen(template) ? new Open(template.text, template.refs) : formatText(template, args)),
  tolower: pure('toLower', (s) => String(s).toLowerCase()),
  toupper: pure('toUpper', (s) => String(s).toUpperCase()),
  trim: pure('trim', (s) => String(s).trim()),
  replace: pure('replace', (s, from, to) => String(s).replaceAll(from, to)),
  split: pure('split', (s, by) => String(s).split(new RegExp([by].flat().map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')))),
  substring: pure('substring', (s, from, length) => String(s).substring(from, length === undefined ? undefined : from + length)),
  join: pure('join', (list, by) => list.join(by)),
  string: pure('string', (v) => (typeof v === 'string' ? v : JSON.stringify(v))),
  startswith: pure('startsWith', (s, x) => lower(s).startsWith(lower(x))),
  endswith: pure('endsWith', (s, x) => lower(s).endsWith(lower(x))),
  // 変換
  int: pure('int', (v) => Number.parseInt(v, 10)),
  bool: pure('bool', (v) => (typeof v === 'string' ? lower(v) === 'true' : Boolean(v))),
  json: pure('json', (s) => JSON.parse(s)),
  null: () => null,
  true: () => true,
  false: () => false,
  // 配列とオブジェクト
  createarray: (args) => args,
  array: shallow('array', (v) => (Array.isArray(v) ? v : [v])),
  createobject: (args) => Object.fromEntries(args.flatMap((k, i) => (i % 2 === 0 ? [[textOf(k), args[i + 1]]] : []))),
  length: shallow('length', (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).length : v.length)),
  empty: shallow('empty', (v) => v == null || v === '' || (typeof v === 'object' && Object.keys(v).length === 0)),
  first: shallow('first', (v) => v[0]),
  last: shallow('last', (v) => v.at(-1)),
  contains: pure('contains', (v, x) => (typeof v === 'string' ? lower(v).includes(lower(x)) : Array.isArray(v) ? v.some((y) => looseEquals(y, x)) : Object.keys(v).some((k) => lower(k) === lower(x)))),
  range: (args, ctx) => (args[1] > MAX_RANGE ? overLimit('range', ctx) : pure('range', (from, count) => Array.from({ length: count }, (_, i) => from + i))(args)),
  take: shallow('take', (v, n) => v.slice(0, n)),
  skip: shallow('skip', (v, n) => v.slice(n)),
  union: shallow('union', (...args) => (Array.isArray(args[0]) ? [...new Set(args.flat())] : Object.assign({}, ...args))),
  items: shallow('items', (v) => Object.entries(v).map(([key, value]) => ({ key, value }))),
  flatten: shallow('flatten', (v) => v.flat()),
  coalesce: (args) => {
    const first = args.find((v) => v != null);
    return first;
  },
  trygetvalue: ([value, ...path]) => path.reduce(member, value),
  map: ([list, fn], ctx) => (isOpen(list) ? new Open(`map(${list.text})`, list.refs) : list.map((item) => lambdaCall(fn, item, ctx))),
  filter: ([list, fn], ctx) => (isOpen(list) ? new Open(`filter(${list.text})`, list.refs) : list.filter((item) => lambdaCall(fn, item, ctx) === true)),
  lambdavariables: ([name], ctx) => ctx.lambda?.[name],
  // 真偽と数
  if: ifValue,
  equals: pure('equals', looseEquals),
  not: pure('not', (v) => !v),
  and: pure('and', (...args) => args.every(Boolean)),
  or: pure('or', (...args) => args.some(Boolean)),
  greater: pure('greater', (a, b) => a > b),
  greaterorequals: pure('greaterOrEquals', (a, b) => a >= b),
  less: pure('less', (a, b) => a < b),
  lessorequals: pure('lessOrEquals', (a, b) => a <= b),
  add: pure('add', (a, b) => a + b),
  sub: pure('sub', (a, b) => a - b),
  mul: pure('mul', (a, b) => a * b),
  div: pure('div', (a, b) => Math.trunc(a / b)),
  mod: pure('mod', (a, b) => a % b),
  min: pure('min', (...args) => Math.min(...args.flat())),
  max: pure('max', (...args) => Math.max(...args.flat())),
  // デプロイのたびに決まる値
  uniquestring: (args) => new Open(`uniqueString(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]),
  guid: (args) => new Open(`guid(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]),
  newguid: () => new Open('newGuid()'),
  utcnow: () => new Open('utcNow()'),
  // テンプレートの中の値
  parameters: ([name], ctx) => ctx.parameter(name),
  variables: ([name], ctx) => ctx.variable(name),
  copyindex: (args, ctx) => {
    const name = args.find((a) => typeof a === 'string');
    const offset = args.find((a) => typeof a === 'number') ?? 0;
    const index = ctx.copies?.[name ?? ''];
    return isOpen(index) || index === undefined ? new Open(`copyIndex(${name ?? ''})`) : index + offset;
  },
  // 実体
  resourceid: idFunction(groupOfArgs),
  subscriptionresourceid: idFunction(() => 'subscription'),
  tenantresourceid: idFunction(() => 'tenant'),
  managementgroupresourceid: idFunction(() => 'tenant'),
  extensionresourceid: extensionId,
  resourceinfo: ([symbol], ctx) => ({ id: ctx.symbolRef(symbol), name: new Open(`resourceInfo(${symbol}).name`) }),
  reference: ([target, , mode], ctx) => ctx.reference(target, mode),
  resourcegroup: (_, ctx) => ctx.groupInfo(),
  subscription: () => ({ id: SUBSCRIPTION, subscriptionId: new Open('subscription().subscriptionId'), tenantId: new Open('subscription().tenantId'), displayName: new Open('subscription().displayName') }),
  tenant: () => new Open('tenant()'),
  managementgroup: () => new Open('managementGroup()'),
  deployment: () => new Open('deployment()'),
  environment: () => new Open('environment()'),
});

function evaluateNode(node, ctx) {
  spend(ctx);
  if (node.kind === 'literal') return node.value;
  if (node.kind === 'member') return member(evaluateNode(node.of, ctx), evaluateNode(node.key, ctx));
  const name = lower(node.name);
  if (name in LAZY) return LAZY[name](node.args, ctx);
  const args = node.args.map((arg) => evaluateNode(arg, ctx));
  if (name.includes('.')) return ctx.userFunction(node.name, args);
  // listKeys などの list* は実行時の値で、参照先だけが読める
  if (name.startsWith('list')) return new Open(`${node.name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);
  const fn = FUNCTIONS[name];
  if (!fn) return new Open(`${node.name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);
  return limited(fn(args, ctx), node.name, ctx);
}

/** 式の文字列か。[[ で始まるものは式ではなく、[ で始まる文字列 */
const isExpression = (text) => text.startsWith('[') && text.endsWith(']') && !text.startsWith('[[');

/** 文字列を評価する。読めない式は未確定にする。黙って文字列のまま残さない */
export function evaluateText(text, ctx) {
  if (text.startsWith('[[')) return text.slice(1);
  if (!isExpression(text)) return text;
  try {
    return evaluateNode(parse(text.slice(1, -1)), ctx);
  } catch {
    return new Open(`unread(${text})`.replaceAll('/', '|'));
  }
}
