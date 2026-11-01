// 読めない値の性質の検査（テスト用）。入力の一部を読めない値に変えても、結果が弱まらないことを確かめる。
//   落ちない: 抽出が例外を投げない
//   公開が弱まらない: public か unknown だったリソースが、private や無しにならない
//   権限が消えない: 権限のあった主体の権限が、0 件にならない
//   対象の権限が消えない（targets を指定したとき）: 対象ごとに、その対象か、対象を問わない権限が残る
// どの IaC でも同じ規則で見る。入力の壊し方は各入口のテストが持つ。乱数は使わず、positions で全位置を決まった順に回す。

const OPEN_STATES = new Set(['public', 'unknown']);

const WIDE_TARGETS = new Set(['unknown', 'all']);

/** 比べるための要約。id は入力を壊しても変わらないものだけを比べる */
export function summaryOf(facts) {
  const grants = facts.relations.filter((r) => r.type === 'grant');
  return {
    exposure: new Map(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure])),
    granted: new Set(grants.map((r) => r.from)),
    targets: new Map(grants.map((r) => [`${r.from} → ${r.to}`, r])),
    // 対象を問わない権限（読めない、すべて）がある主体。どの対象の権限が残っているとも言える
    wide: new Set(grants.filter((r) => WIDE_TARGETS.has(r.detail?.scope?.targets)).map((r) => r.from)),
    ids: new Set(facts.resources.map((r) => r.id)),
  };
}

/**
 * @param {ReturnType<typeof summaryOf>} base 壊す前の結果
 * @param {object} facts 壊したあとの正本
 * @param {{ targets?: boolean }} [options] targets は対象ごとの権限の消失も見る
 * @returns {string[]} 弱まったところ。壊した結果リソース自体が読めなくなったものは、未読に残っていれば問わない
 */
export function weakened(base, facts, { targets = false } = {}) {
  const after = summaryOf(facts);
  const unread = (facts.meta.unreadModules ?? []).length > 0;
  const gone = (id) => !after.ids.has(id) && unread;
  const exposure = [...base.exposure].filter(([id, state]) => OPEN_STATES.has(state) && !OPEN_STATES.has(after.exposure.get(id)) && !gone(id)).map(([id, state]) => `${id}: ${state} → ${after.exposure.get(id) ?? '無し'}`);
  const grants = [...base.granted].filter((id) => !after.granted.has(id) && !gone(id)).map((id) => `${id}: 権限が消えた`);
  // sensitive な値の入った外部の対象は、値を伏せて残る
  const hiddenExternal = (from, to) => to.startsWith('external:') && after.targets.has(`${from} → external:********`);
  const lost = [...base.targets]
    .filter(([key, { from, to }]) => after.granted.has(from) && !after.targets.has(key) && !after.wide.has(from) && !gone(from) && !gone(to) && !hiddenExternal(from, to))
    .map(([key]) => `${key}: 権限が消えた`);
  return [...exposure, ...grants, ...(targets ? lost : [])];
}

/**
 * 木のすべての位置（オブジェクト、配列、スカラー）を、深さ優先の決まった順に返す。根は含まない
 * @param {unknown} node
 * @param {(node: unknown) => boolean} [isLeaf] 中に入らない節
 * @returns {Generator<Array<string|number>>} パス
 */
export function* positions(node, isLeaf = () => false, path = []) {
  if (path.length) yield path;
  if (node == null || typeof node !== 'object' || isLeaf(node)) return;
  for (const [key, value] of Object.entries(node)) yield* positions(value, isLeaf, [...path, Array.isArray(node) ? Number(key) : key]);
}

export const valueOf = (tree, path) => path.reduce((node, key) => node?.[key], tree);

/** パスの値を書き換える。途中の節は無ければ作る */
export function setAt(tree, path, value) {
  const parent = path.slice(0, -1).reduce((node, key, i) => (node[key] ??= typeof path[i + 1] === 'number' ? [] : {}), tree);
  if (value === undefined && !Array.isArray(parent)) delete parent[path.at(-1)];
  else parent[path.at(-1)] = value;
}

/**
 * 入力の全位置を 1 つずつ壊して、落ちないことと弱まらないことを確かめる
 * @param {object} base 壊す前の正本
 * @param {Iterable<{ label: string, extract: () => object }>} cases
 * @param {{ targets?: boolean }} [options] weakened の指定
 * @returns {{ count: number, problems: string[] }}
 */
export function checkAll(base, cases, options) {
  const summary = summaryOf(base);
  const problems = [];
  let count = 0;
  for (const { label, extract } of cases) {
    count += 1;
    try {
      problems.push(...weakened(summary, extract(), options).map((found) => `${label}: ${found}`));
    } catch (error) {
      problems.push(`${label}: 落ちた ${error.message}`);
    }
  }
  return { count, problems };
}
