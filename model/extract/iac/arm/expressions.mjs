export class Open {
  constructor(text, refs = []) {
    this.text = text;
    this.refs = refs;
  }
}

export class Ref extends Open {
  constructor(type, names, scope) {
    super(`/${scope}/providers/${type.split('/').flatMap((part, i) => (i === 0 ? [part] : [part, names[i - 1]])).join('/')}`);
    this.refs = [this];
    this.type = type;
    this.names = names;
    this.scope = scope;
  }
}

export class Named extends Open {
  constructor(value, ref) {
    super(String(value), [ref]);
    this.value = value;
  }
}

export class Reference extends Open {
  constructor(target, path = [], outputs = undefined) {
    super(`reference(${target.text})${path.map((p) => `.${p}`).join('')}`, [target]);
    this.target = target;
    this.path = path;
    this.outputs = outputs;
  }
}

export class Default {
  constructor(value) {
    this.value = value;
  }
}

export const isOpen = (value) => value instanceof Open;
export const pointsAt = (value) => value instanceof Ref || value instanceof Reference;
export const SUBSCRIPTION = new Ref('Microsoft.Subscription/subscriptions', ['deployment'], 'tenant');
export const refsOf = (value) => {
  if (isOpen(value)) return value.refs;
  if (Array.isArray(value)) return value.flatMap(refsOf);
  return value && typeof value === 'object' ? Object.values(value).flatMap(refsOf) : [];
};
const containsOpen = (value) => isOpen(value) || (Array.isArray(value) ? value.some(containsOpen) : Boolean(value) && typeof value === 'object' && Object.values(value).some(containsOpen));
const textOf = (value) => (isOpen(value) ? value.text : typeof value === 'string' ? value : JSON.stringify(value));

// https://github.com/MicrosoftDocs/azure-docs/blob/main/articles/azure-resource-manager/templates/template-functions-array.md
const MAX_RANGE = 10000;
const MAX_STEPS = 3000000;
const MAX_VALUE_SIZE = 1000000;

const sizes = new WeakMap();

function sizeOf(value) {
  if (typeof value === 'string') return value.length;
  if (isOpen(value)) return value.text.length;
  if (value === null || typeof value !== 'object') return 1;
  if (!sizes.has(value)) sizes.set(value, Object.values(value).reduce((total, item) => total + sizeOf(item), 1));
  return sizes.get(value);
}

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

const lower = (s) => s.toLowerCase();

const pure = (name, compute) => (args) => {
  if (args.some(containsOpen)) return new Open(`${name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);
  return compute(...args);
};

const shallow = (name, compute) => (args) => {
  if (args.some(isOpen)) return new Open(`${name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);
  return compute(...args);
};

function looseEquals(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return lower(a) === lower(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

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

const uncomputed = (name, args) => new Open(`${name}(${args.map(textOf).join(',')})`.replaceAll('/', '|'), [...new Set(args.flatMap(refsOf))]);

const FUNCTIONS = Object.freeze({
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
  int: pure('int', (v) => Number.parseInt(v, 10)),
  bool: pure('bool', (v) => (typeof v === 'string' ? lower(v) === 'true' : Boolean(v))),
  json: pure('json', (s) => JSON.parse(s)),
  null: () => null,
  true: () => true,
  false: () => false,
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
  uniquestring: (args) => uncomputed('uniqueString', args),
  guid: (args) => uncomputed('guid', args),
  newguid: () => new Open('newGuid()'),
  utcnow: () => new Open('utcNow()'),
  parameters: ([name], ctx) => ctx.parameter(name),
  variables: ([name], ctx) => ctx.variable(name),
  copyindex: (args, ctx) => {
    const name = args.find((a) => typeof a === 'string');
    const offset = args.find((a) => typeof a === 'number') ?? 0;
    const index = ctx.copies?.[name ?? ''];
    return isOpen(index) || index === undefined ? new Open(`copyIndex(${name ?? ''})`) : index + offset;
  },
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
  const fn = FUNCTIONS[name];
  if (!fn) return uncomputed(node.name, args);
  return limited(fn(args, ctx), node.name, ctx);
}

// https://github.com/MicrosoftDocs/azure-docs/blob/main/articles/azure-resource-manager/templates/template-expressions.md
const ESCAPED_BRACKET = '[[';

const isExpression = (text) => text.startsWith('[') && text.endsWith(']');

export function evaluateText(text, ctx) {
  if (text.startsWith(ESCAPED_BRACKET)) return text.slice(1);
  if (!isExpression(text)) return text;
  try {
    return evaluateNode(parse(text.slice(1, -1)), ctx);
  } catch {
    return new Open(`unread(${text})`.replaceAll('/', '|'));
  }
}
