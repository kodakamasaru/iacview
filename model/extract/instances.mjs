// 抽出（インスタンス）: ブロックへの参照を、count / for_each のインスタンスに絞る。
// plan の参照はブロック単位なので、添字、each の使い方、値に書かれた識別子の順に決める。
// キー名や短い識別子の一致で決めたものは、each の keyNamed などに残し、推定として記録する。
import { instanceKey, stripIndex } from './address.mjs';
import { UNREAD_LOCAL } from './scopes.mjs';
import { SENSITIVE } from './sensitive.mjs';
import { anyUnknown, escapeRegExp, stringsIn } from './values.mjs';

// 参照に書かれたインスタンスの指定（x.this["raw"]、x.app[0]）
const INDEXED_REF = /^((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\[("[^"]*"|\d+)\]/;

// アドレスの先頭のモジュールの並び（module.m["a"].module.n[0].）
const MODULE_INSTANCES = /^(?:module\.[\w-]+(?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])?\.)*/;
const MODULE_INSTANCE = /module\.([\w-]+)((?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])?)\./g;

/** インスタンスのアドレスのうち、キーを含むモジュールの部分。ルートは空 */
export const moduleInstancesOf = (address) => address.match(MODULE_INSTANCES)[0];

/** 2 つのアドレスが、同じモジュールの呼び出しで別のインスタンスに分かれていないか */
function sameModuleInstance(a, b) {
  const [ours, theirs] = [a, b].map((address) => [...moduleInstancesOf(address).matchAll(MODULE_INSTANCE)]);
  const diverged = ours.findIndex((m, i) => theirs[i]?.[1] !== m[1] || theirs[i][2] !== m[2]);
  return diverged < 0 || theirs[diverged]?.[1] !== ours[diverged][1];
}

/** key が、target を区切り（- _ . / :）で囲まれた部分として含むか（domain00-api は domain00 を含むが domain0 は含まない） */
function hasToken(key, target) {
  return new RegExp(`(^|[-_./:])${escapeRegExp(target)}($|[-_./:])`).test(key);
}

// 値の突き合わせに使う属性
const NAME_ATTRS = Object.freeze(['name']);
// 値がリソースの説明で、参照を書く場所ではない属性
const NON_REFERENCE_ATTRS = new Set(['tags', 'tags_all', 'timeouts']);
export const IDENTIFIER_ATTRS = Object.freeze(['id', ...NAME_ATTRS, 'url']);
export const MIN_IDENTIFIER_LENGTH = 3;

/** text の中に id が 1 語として現れるか（domain01 は domain010 や domain01-api には合わない） */
function mentions(text, id) {
  if (!text.includes(id)) return false;
  return new RegExp(`(^|[^\\w-])${escapeRegExp(id)}($|[^\\w-])`).test(text);
}

/** 同じ属性の値（環境変数、ポリシーの JSON など）に名前や識別子が書かれているインスタンス。無ければ null */
function instancesInOwnValues(instances, { ownText, identifiersOf }) {
  const found = instances.filter((a) => identifiersOf(a).some((id) => mentions(ownText, id)));
  return found.length ? found : null;
}

/** キー名の一致で絞った結果を、推定として覚えておく */
function keyNamed(instances, each) {
  instances.forEach((a) => each.keyNamed.add(a));
  return instances;
}

/**
 * 1つのブロックのインスタンスのうち、each の使い方から決まるもの。決まらなければ null。
 *   x["${each.key}-worker"]            : ソースのテンプレートを自分のキーで展開したもの
 *   x[each.key] / x[count.index]       : 自分と同じキー・番号
 *   x[local.m[each.key]]               : locals の map に書かれた値
 *   x[each.value] / x[each.value.k]    : for_each の map に書かれた値（toset や for_each = x.y ならキーそのもの）
 *   map が生成されていて値が読めないとき : 自分の値に書かれた名前・識別子で決める
 *   それも読めないとき                    : 自分のキーに区切りで含まれる名前が1つだけなら、それ（domain00-api → domain00）。推定として記録する
 *   each を使う添字で、値が読めるとき      : 自分の値に書かれたもの（x["${each.key}-worker"] は plan に添字が出ない）
 *   値が未確定のとき                      : 名前に自分のキーを含むもの（domain00 → domain00-worker）。推定として記録する
 */
function eachInstances(block, instances, refs, each) {
  const { prefix, key, values, templates, indirect, localLiterals } = each;
  const withKeys = (keys) => instances.filter((a) => keys.includes(instanceKey(a)));
  const viaLocals = indirect[block.slice(prefix.length)];
  // x[local.m[each.key]] は自分と同じキーを指すわけではない。map に書かれた値が読めなければ決めない
  if (viaLocals) {
    const looked = withKeys(viaLocals.flatMap((name) => localLiterals[name]?.[key] ?? []));
    return looked.length ? looked : null;
  }
  const expanded = withKeys((templates[block.slice(prefix.length)] ?? []).map((t) => t.replaceAll('${each.key}', key)));
  if (expanded.length) return expanded;
  if (refs.some((r) => r === 'each.key' || r === 'count.index') && withKeys([key]).length) return withKeys([key]);
  if (!refs.some((r) => r === 'each.value' || r.startsWith('each.value.'))) return refs.includes('each.key') ? instancesNamedByOwnKey(instances, each) : null;
  if (withKeys(values).length) return withKeys(values);
  const byValue = instancesInOwnValues(instances, each);
  if (byValue) return byValue;
  const inOwnKey = instances.filter((a) => /\D/.test(instanceKey(a) ?? '') && hasToken(key, instanceKey(a)));
  return inOwnKey.length === 1 ? keyNamed(inOwnKey, each) : null;
}

function instancesNamedByOwnKey(instances, each) {
  if (each.known) return instancesInOwnValues(instances, each);
  const named = instances.filter((a) => hasToken(instanceKey(a) ?? '', each.key));
  return named.length ? keyNamed(named, each) : null;
}

// module の map の出力をキーで引く参照（module.net.subnet_ids["public"]）
const MODULE_OUTPUT_KEY = /^module\.[\w-]+\.[\w-]+\["([^"]+)"\]/;

/**
 * module の出力が { for ... } で作った map のとき、plan JSON からは中身が分からず、全インスタンスに解決される。
 * 自分の値に書かれた ID や識別子で決める。値で決まらなければ、参照のキーと添字を突き合わせて絞り
 * （public → x.this["public-0"]）、推定として記録する。当てはまるものが無ければ null
 */
function outputKeyInstances(instances, refs, each) {
  const keys = refs.map((r) => r.match(MODULE_OUTPUT_KEY)?.[1]).filter(Boolean);
  if (!keys.length) return null;
  const byValue = instancesInOwnValues(instances, each);
  if (byValue) return byValue;
  const matched = instances.filter((a) => keys.some((k) => each.labelsOf(a).some((label) => hasToken(label, k))));
  return matched.length ? keyNamed(matched, each) : null;
}

/**
 * ブロックの参照をインスタンスに絞る。同じモジュールのインスタンスの中の相手だけが候補（module.m["a"] の中は module.m["a"] を指す）。
 *   x["k"] / x[0]              : そのインスタンスだけ
 *   module.m.out["k"]          : outputKeyInstances
 *   each を使う添字            : eachInstances
 * それ以外はブロックのすべてのインスタンス
 */
function narrowInstances(addresses, refs, each) {
  const reachable = addresses.filter((a) => sameModuleInstance(a, each.moduleInstances));
  const literal = refs.map((r) => r.match(INDEXED_REF)).filter(Boolean).map((m) => ({ block: `${each.prefix}${m[1]}`, address: `${each.moduleInstances}${m[1]}[${m[2]}]` }));
  const kept = new Map([...new Set(reachable.map(stripIndex))].map((block) => {
    const instances = reachable.filter((a) => stripIndex(a) === block);
    const pinned = literal.filter((l) => l.block === block).map((l) => l.address);
    if (pinned.length) return [block, new Set(instances.filter((a) => pinned.includes(a)))];
    const byEach = each.key != null ? eachInstances(block, instances, refs, each) : null;
    return [block, new Set(byEach ?? outputKeyInstances(instances, refs, each) ?? (each.known ? instancesInOwnValues(instances, each) : null) ?? instances)];
  }));
  const narrowed = reachable.filter((a) => kept.get(stripIndex(a)).has(a));
  // each の値が指すブロックは候補の中の 1 つ。値が読めるなら、値に書かれたブロックだけにする
  const viaEach = each.known && refs.some((r) => r.startsWith('each.')) ? instancesInOwnValues(narrowed, each) : null;
  return viaEach ?? narrowed;
}

const isLongForm = (id) => /[:/]/.test(id);
const MAX_SPAN_CUTS = 24;

/**
 * スタックごとの、識別子 → インスタンス。名前は別のリソースと重なるので使わない。
 * 同じ識別子を持つインスタンスのうち、長い形の識別子（: や / を含む）も持つものが本体（id が本体の名前と同じ部品を除く）
 */
export function identifierIndex(instances, identifierAttrs, blocks) {
  const attrs = [...IDENTIFIER_ATTRS.filter((attr) => !NAME_ATTRS.includes(attr)), ...identifierAttrs];
  // 式で別のリソースを参照している属性は、相手の識別子の写し（別のリソースの ID をそのまま書いた属性）
  const copied = (r, attr) => (blocks.get(stripIndex(r.address))?.cfg.expressions?.[attr]?.references?.length ?? 0) > 0;
  const idsOf = (r) => attrs.filter((attr) => !copied(r, attr)).map((attr) => r.values?.[attr]).filter((v) => typeof v === 'string' && v.length >= MIN_IDENTIFIER_LENGTH && v !== SENSITIVE);
  const owners = new Map();
  instances.forEach((r, address) => idsOf(r).forEach((id) => {
    const key = `${r.stack ?? ''}|${id}`;
    owners.set(key, [...(owners.get(key) ?? []), address]);
  }));
  const main = (addresses) => {
    const withLongForm = addresses.filter((a) => idsOf(instances.get(a)).some(isLongForm));
    return withLongForm.length ? withLongForm : addresses;
  };
  return { owners: new Map([...owners].map(([key, addresses]) => [key, main(addresses)])), stackOf: (address) => instances.get(address)?.stack ?? '' };
}

/** 文字列の中の、: と / で区切られた範囲。長い形の識別子が値の途中にあるとき（呼び出し用の URI など）に使う */
function spansOf(text) {
  const cuts = [...text.matchAll(/[:/]/g)].map((m) => m.index);
  if (!cuts.length || cuts.length > MAX_SPAN_CUTS) return [];
  const starts = [0, ...cuts.map((c) => c + 1)];
  const ends = [...cuts, text.length];
  return starts.flatMap((start) => ends.filter((end) => end > start).map((end) => text.slice(start, end)));
}

/**
 * 値に書かれた識別子のインスタンス。短い識別子は全体の一致だけを見る（途中で探すとホスト名やパスの一部に当たる）。
 * 事実として扱うのは、文字列の全体が長い形の識別子と一致するとき（末尾の /* は対象の範囲なので除く）だけ。
 * 短い識別子は名前と同じことがあり、途中の長い形は説明文の中かもしれないので、valueTargets に入れて推定にする。
 * 途中の一致は最も長いものだけを使う（/app/db/password の親の /app/db を指さない）
 */
function instancesIdentifiedIn(value, { address, identified: { owners, stackOf }, valueTargets }) {
  const stack = stackOf(address);
  const lookup = (id) => owners.get(`${stack}|${id}`) ?? [];
  const scope = (text) => text.replace(/[/:]\*$/, '');
  const whole = new Set(stringsIn(value).map(scope));
  const words = stringsIn(value).flatMap((text) => text.split(/[\s"',;=()]+/)).map(scope);
  const known = [...new Set(words.flatMap((word) => [word, ...spansOf(word)]).filter(isLongForm))].filter((id) => lookup(id).length);
  const longest = known.filter((id) => !known.some((other) => other !== id && other.includes(id)));
  const exact = longest.filter((id) => whole.has(id)).flatMap(lookup);
  const guessed = [...longest.filter((id) => !whole.has(id)), ...words.filter((word) => !isLongForm(word))].flatMap(lookup).filter((a) => a !== address && !exact.includes(a));
  guessed.forEach((a) => valueTargets.add(a));
  return [...new Set([...exact, ...guessed])].filter((a) => a !== address);
}

/**
 * local を通る参照。ソースが無いと参照先が分からないので、値が読めれば値で決める。
 * 値が未確定なら unreadLocal を残す。必ず指す種類が分かっている読み取りで、候補が 1 つだけなら使う（requiredRefOfType）
 */
function withUnreadLocal(expr, each) {
  if (NON_REFERENCE_ATTRS.has(each.attr)) return expr;
  if (each.known) {
    return { ...expr, resolved: [...new Set([...expr.resolved, ...instancesIdentifiedIn(each.ownValue, each)])] };
  }
  // 一部の参照が読めていても、local の分は読めていない
  const unreadLocal = { modulePath: each.modulePath, stack: each.stack, soleTargets: each.soleTargets, unreadExpressions: each.unreadExpressions };
  each.unreadExpressions.add(unreadLocal);
  return expr.resolved.length ? expr : { ...expr, unreadLocal };
}

/**
 * dynamic のブロックは configuration に式が出ない。ソースが無ければ、値に書かれた識別子から参照を作る。
 * 値が読めないのに中身があるブロックは、読めなかった参照として数える。丸ごと未確定のブロックは計算される値なので数えない
 */
export function valueBlocks(ownValues, expressions, each, unknown = {}) {
  const blockAttrs = Object.entries(ownValues).filter(([attr, value]) => expressions[attr] === undefined && value != null && typeof value === 'object' && Object.keys(value).length && !NON_REFERENCE_ATTRS.has(attr));
  const blocks = blockAttrs.map(([attr, value]) => [attr, instancesIdentifiedIn(value, each)]);
  blocks.filter(([attr, found]) => !found.length && anyUnknown(unknown[attr]) && unknown[attr] !== true).forEach(([attr]) => each.unreadExpressions.add(attr));
  return Object.fromEntries(blocks.filter(([, found]) => found.length).map(([attr, resolved]) => [attr, [{ dynamic: { resolved } }]]));
}

export /** resolvedBlocks（ブロック単位）を、インスタンスのアドレスの resolved に変換する */
function withInstances(expr, toInstances, each) {
  if (Array.isArray(expr)) return expr.map((e) => withInstances(e, toInstances, each));
  if (expr == null || typeof expr !== 'object') return expr;
  const { resolvedBlocks, resolvedRefs, ...rest } = expr;
  const mapped = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === 'references' || k === 'constant_value' ? v : withInstances(v, toInstances, each)]));
  const narrowed = resolvedBlocks ? { ...mapped, resolved: narrowInstances(toInstances(resolvedBlocks), resolvedRefs, each) } : mapped;
  const result = resolvedBlocks?.includes(UNREAD_LOCAL) ? withUnreadLocal(narrowed, each) : narrowed;
  // 入口が名前の一致で選んだ参照は、キー名の一致と同じく推定の関係になる
  if (expr.inferred) result.resolved?.forEach((address) => each.keyNamed.add(address));
  return result;
}
