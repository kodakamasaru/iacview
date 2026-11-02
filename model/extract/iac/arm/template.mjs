// 入口（ARM）: テンプレートを展開して、リソースの実体の一覧にする。
// 配列とシンボリック名の resources、入れ子の子リソース、copy、Microsoft.Resources/deployments（Bicep の module）を読む。
// 種類や属性の意味は知らない。式の評価はここで終え、後の段は Open と定数だけを見る。dependsOn は順番の指定なので読まない。
import { evaluateText, isOpen, Open, Ref, Reference } from './expressions.mjs';

// ARM の copy の上限
const MAX_COPIES = 800;
// 展開するリソースの上限。ネストしたデプロイを含む全体で、1 つのテンプレートの上限 800 の数倍
const MAX_INSTANCES = 4000;

const DEPLOYMENT = 'Microsoft.Resources/deployments';
const GROUP = 'Microsoft.Resources/resourceGroups';
// リソースグループを指定しないデプロイの、デプロイ先の名前。テンプレートからは読めない
export const DEPLOYMENT_GROUP = 'デプロイ先のリソースグループ';

const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

/** テンプレートの範囲。リソースグループ（''）、サブスクリプション、テナント */
function scopeOfSchema(doc, inherited) {
  const schema = String(doc.$schema ?? '');
  if (/tenantDeploymentTemplate|managementGroupDeploymentTemplate/i.test(schema)) return 'tenant';
  return /subscriptionDeploymentTemplate/i.test(schema) ? 'subscription' : inherited;
}

const lazyTable = (entries, compute) => {
  const cache = new Map();
  const running = new Set();
  return (name) => {
    const key = String(name).toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const found = entries.find(([k]) => k.toLowerCase() === key);
    if (!found || running.has(key)) return new Open(`unread(${name})`);
    running.add(key);
    const value = compute(found[1], found[0]);
    cache.set(key, value);
    return value;
  };
};

function parameterValue(declared, name, passed, ctx) {
  if (declared.type?.toLowerCase().startsWith('secure')) return new Open(`parameters('${name}')`);
  const given = passed?.(name);
  if (given !== undefined) return given;
  return declared.defaultValue === undefined ? new Open(`parameters('${name}')`) : evaluate(declared.defaultValue, ctx);
}

function variablesOf(template) {
  const { copy = [], ...named } = template.variables ?? {};
  const copied = copy.map((c) => [c.name, { copyOf: c }]);
  return [...Object.entries(named), ...copied];
}

/** copy の件数。読めても上限の外なら、読めない件数と同じにする */
function copyCount(count, name, ctx) {
  const total = evaluate(count, ctx);
  if (Number.isInteger(total) && total >= 0 && total <= MAX_COPIES) return total;
  ctx.state.notes.push(`件数の読めない copy: ${name}`);
  return isOpen(total) ? total : new Open(`copy(${name})`);
}

function copied({ name, count, input }, ctx) {
  const total = copyCount(count, name, ctx);
  if (isOpen(total)) return new Open(`copy(${name})`, total.refs);
  return Array.from({ length: total }, (_, i) => evaluate(input, { ...ctx, copies: { ...ctx.copies, [name]: i } }));
}

function userFunctions(template) {
  return (template.functions ?? []).flatMap(({ namespace, members }) => Object.entries(members).map(([name, fn]) => [`${namespace}.${name}`.toLowerCase(), fn]));
}

/** 式の値をすべて読む。読めない所は Open になる */
export function evaluate(node, ctx) {
  if (typeof node === 'string') return evaluateText(node, ctx);
  if (isOpen(node)) return node;
  if (Array.isArray(node)) return node.map((item) => evaluate(item, ctx));
  if (node === null || typeof node !== 'object') return node;
  const { copy, ...rest } = node;
  const entries = Object.entries(rest).map(([key, value]) => {
    const name = evaluateText(key, ctx);
    return [isOpen(name) ? name.text : String(name), evaluate(value, ctx)];
  });
  const expanded = Array.isArray(copy) ? copy.map((c) => [c.name, copied(c, ctx)]) : copy === undefined ? [] : [['copy', evaluate(copy, ctx)]];
  return Object.fromEntries([...entries, ...expanded]);
}

const namesOf = (name) => (isOpen(name) ? name.text : String(name)).split('/');

/** type が a/providers/b の形なら、a のリソースに付いた b のリソース */
function extensionOf(type, names) {
  const [base, extension] = type.split(/\/providers\//i);
  if (!extension) return null;
  const depth = base.split('/').length - 1;
  const namespace = names[depth];
  return { target: new Ref(base, names.slice(0, depth), ''), type: `${namespace}/${extension}`, names: names.slice(depth + 1) };
}

/** 入れ子を含めた宣言の一覧 */
function declarations(template) {
  const list = Array.isArray(template.resources) ? template.resources.map((raw) => ['', raw]) : Object.entries(template.resources ?? {});
  return list.map(([symbol, raw]) => ({ symbol, raw }));
}

function scopeOfDeclared(raw, ctx) {
  const group = raw.resourceGroup === undefined ? undefined : evaluate(raw.resourceGroup, ctx);
  if (group !== undefined) return isOpen(group) ? group.text : group;
  return raw.subscriptionId === undefined ? ctx.scope : 'subscription';
}

/** copy を広げ、名前と種類を決める。子リソースは親の名前の下に続ける */
function expand({ symbol, raw }, ctx, parent = null) {
  if (typeof raw?.type !== 'string') {
    ctx.state.notes.push(`読めないリソース: ${symbol}`);
    return [];
  }
  const type = parent && !raw.type.startsWith('Microsoft.') ? `${parent.type}/${raw.type}` : raw.type;
  const instances = (index) => {
    ctx.state.expanded += 1;
    if (ctx.state.expanded === MAX_INSTANCES + 1) ctx.state.notes.push(`上限超えのリソース: ${raw.type} 以降`);
    if (ctx.state.expanded > MAX_INSTANCES) return [];
    const local = index === null ? ctx : { ...ctx, copies: { ...ctx.copies, '': index, ...(raw.copy?.name ? { [raw.copy.name]: index } : {}) } };
    const name = evaluate(raw.name, local);
    const names = [...(parent?.names ?? []), ...namesOf(name)];
    const item = { symbol, raw, type, names, name, ctx: local, index, parent };
    const children = Array.isArray(raw.resources) ? raw.resources : [];
    return [item, ...children.flatMap((child) => expand({ symbol: '', raw: child }, local, item))];
  };
  if (!raw.copy) return instances(null);
  const count = copyCount(raw.copy.count, raw.copy.name ?? raw.type, ctx);
  if (isOpen(count)) return instances(new Open(`copyIndex(${raw.copy.name ?? ''})`));
  return Array.from({ length: count }, (_, i) => instances(i)).flat();
}

const conditionOf = (item) => (item.raw.condition === undefined ? true : evaluate(item.raw.condition, item.ctx));

/** 親か自分の条件が読めず、あるとは言い切れないリソースか */
const isConditional = (item) => item !== null && (isOpen(conditionOf(item)) || isConditional(item.parent));

/** ID の定義。Open はそのまま渡す。type か割り当てた ID が読めなければ、未読に残す */
function identityOf(raw, ctx, owner) {
  const value = typeof raw === 'string' ? evaluate(raw, ctx) : raw;
  if (value == null) return undefined;
  const unread = () => ctx.state.notes.push(`読めない ID: ${owner}`);
  if (isOpen(value)) {
    unread();
    return value;
  }
  const type = evaluate(value.type, ctx);
  const written = value.userAssignedIdentities;
  const assigned = typeof written === 'string' ? evaluate(written, ctx) : written;
  const ids = isOpen(assigned) ? assigned : Object.keys(assigned ?? {}).map((key) => evaluateText(key, ctx));
  if (isOpen(type) || isOpen(ids)) unread();
  return { type, ids };
}

function targetOf(raw, ctx) {
  if (raw.scope === undefined) return undefined;
  return ctx.symbols.has(raw.scope) ? ctx.symbolRef(raw.scope) : evaluate(raw.scope, ctx);
}

function instanceOf(item, conditional) {
  const { raw, ctx: local } = item;
  const extension = extensionOf(item.type, item.names);
  const read = (key) => (raw[key] === undefined ? undefined : evaluate(raw[key], local));
  const properties = read('properties') ?? {};
  if (isOpen(properties)) local.state.notes.push(`本体の読めないリソース: ${item.names.join('/')}`);
  return {
    armType: extension?.type ?? item.type,
    names: extension?.names ?? item.names,
    name: item.name,
    symbol: item.symbol,
    scope: scopeOfDeclared(raw, local),
    level: local.scope,
    target: extension?.target ?? targetOf(raw, local),
    location: read('location'),
    tags: read('tags'),
    sku: read('sku'),
    kind: read('kind'),
    zones: read('zones'),
    identity: identityOf(raw.identity, local, item.names.join('/')),
    properties,
    conditional,
  };
}

function registerGroup(item, state) {
  const location = item.raw.location === undefined ? undefined : evaluate(item.raw.location, item.ctx);
  if (location !== undefined) state.groups.set(item.names[0].toLowerCase(), location);
}

/** ネストしたデプロイ。パラメータと出力は読まれたときに評価する */
function registerDeployment(item, state) {
  const { raw, ctx } = item;
  const { template, parameters = {}, expressionEvaluationOptions, templateLink } = raw.properties ?? {};
  const key = String(item.names[0]).toLowerCase();
  if (template === null || typeof template !== 'object') {
    state.notes.push(`読めないネストのテンプレート: ${templateLink?.uri ?? templateLink?.relativePath ?? item.names[0]}`);
    state.deployments.set(key, { outputs: () => new Open(`outputs(${item.names[0]})`), run: () => {} });
    return;
  }
  const passed = (name) => {
    if (typeof parameters === 'string') return new Open(`parameters('${name}')`);
    const entry = Object.entries(parameters).find(([k]) => sameText(k, name))?.[1];
    if (typeof entry === 'string') return evaluate(entry, ctx);
    return entry?.value === undefined ? undefined : evaluate(entry.value, ctx);
  };
  const scope = scopeOfSchema(template, scopeOfDeclared(raw, ctx));
  const inner = expressionEvaluationOptions?.scope?.toLowerCase() === 'inner' ? contextOf(template, { scope, passed, state }) : { ...contextOf(template, { scope, passed, state }), parameter: ctx.parameter, variable: ctx.variable };
  const outputs = () => {
    const entries = Object.entries(template.outputs ?? {}).map(([name, output]) => [name, { value: output.copy ? copied({ name, ...output.copy }, inner) : evaluate(output.value, inner) }]);
    return Object.fromEntries(entries);
  };
  state.deployments.set(key, { outputs, run: (conditional) => deploy(template, { ...inner, conditional }) });
}

function referenceOf(target, ctx) {
  if (target instanceof Ref) {
    const deployment = target.type.toLowerCase() === DEPLOYMENT.toLowerCase() ? ctx.state.deployments.get(target.names[0].toLowerCase()) : null;
    return new Reference(target, [], deployment?.outputs);
  }
  if (isOpen(target)) return new Open(`reference(${target.text})`, target.refs);
  if (ctx.symbols.has(String(target).replace(/\[\d+\]$/, ''))) return referenceOf(ctx.symbolRef(target), ctx);
  const named = declarations(ctx.template).find(({ raw }) => evaluate(raw.name, ctx) === target);
  return named ? referenceOf(new Ref(named.raw.type, namesOf(target), ctx.scope), ctx) : new Open(`reference(${target})`);
}

/** テンプレートごとの式の文脈 */
function contextOf(template, { scope, passed, state }) {
  const ctx = {
    template,
    scope,
    state,
    copies: {},
    symbols: new Map(Array.isArray(template.resources) ? [] : Object.entries(template.resources ?? {})),
    reference: (target) => referenceOf(target, ctx),
    symbolRef(text) {
      const [, symbol, index] = String(text).match(/^(.+?)(?:\[(\d+)\])?$/);
      const raw = ctx.symbols.get(symbol);
      if (!raw) return new Open(`resourceInfo(${text})`);
      const local = index === undefined ? ctx : { ...ctx, copies: { ...ctx.copies, '': Number(index), ...(raw.copy?.name ? { [raw.copy.name]: Number(index) } : {}) } };
      return new Ref(raw.type, namesOf(evaluate(raw.name, local)), scopeOfDeclared(raw, local));
    },
    groupInfo() {
      const name = scope === '' ? DEPLOYMENT_GROUP : scope;
      return {
        id: new Ref(GROUP, [name], 'subscription'),
        name: scope === '' ? new Open('resourceGroup().name') : scope,
        location: state.groups.get(name.toLowerCase()) ?? new Open('resourceGroup().location'),
      };
    },
    userFunction(name, args) {
      const key = name.toLowerCase();
      const fn = functions.get(key);
      if (!fn) return new Open(`${name}()`);
      if (state.calling.includes(key)) {
        state.notes.push(`自分を呼ぶ関数: ${name}`);
        return new Open(`${name}()`);
      }
      const bound = Object.fromEntries((fn.parameters ?? []).map((p, i) => [p.name.toLowerCase(), args[i]]));
      state.calling.push(key);
      try {
        return evaluate(fn.output.value, { ...ctx, parameter: (p) => bound[String(p).toLowerCase()] });
      } finally {
        state.calling.pop();
      }
    },
  };
  const functions = new Map(userFunctions(template));
  ctx.parameter = lazyTable(Object.entries(template.parameters ?? {}), (declared, name) => parameterValue(declared, name, passed, ctx));
  ctx.variable = lazyTable(variablesOf(template), (value) => (value?.copyOf ? copied(value.copyOf, ctx) : evaluate(value, ctx)));
  return ctx;
}

function deploy(template, ctx) {
  const { state } = ctx;
  const items = declarations(template).flatMap((declared) => expand(declared, ctx)).filter((item) => !item.raw.existing);
  const isDeployment = (item) => sameText(item.type, DEPLOYMENT);
  items.filter(isDeployment).forEach((item) => registerDeployment(item, state));
  items.filter((item) => sameText(item.type, GROUP)).forEach((item) => registerGroup(item, state));
  items.forEach((item) => {
    const condition = conditionOf(item);
    if (condition === false) return;
    if (isOpen(condition)) state.notes.push(`条件の読めないリソース: ${item.names.join('/')}`);
    const conditional = Boolean(ctx.conditional) || isConditional(item);
    if (isDeployment(item)) state.deployments.get(String(item.names[0]).toLowerCase()).run(conditional);
    else state.instances.push(instanceOf(item, conditional));
  });
}

/**
 * @param {object} doc ARM テンプレート
 * @returns {{ instances: object[], notes: string[] }} notes は読めなかった箇所
 */
export function readTemplate(doc) {
  const state = { instances: [], notes: [], deployments: new Map(), groups: new Map(), calling: [], expanded: 0, steps: 0 };
  deploy(doc, contextOf(doc, { scope: scopeOfSchema(doc, ''), state }));
  return { ...state, notes: [...new Set(state.notes)] };
}
