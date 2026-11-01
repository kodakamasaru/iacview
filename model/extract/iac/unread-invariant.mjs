// 読めない値の性質の検査（テスト用）。入力の一部を読めない値に変えても、結果が弱まらないことを確かめる。
//   落ちない: 抽出が例外を投げない
//   公開が弱まらない: public か unknown だったリソースが、private や無しにならない
//   権限が消えない: 権限のあった主体の権限が、0 件にならない
// どの IaC でも同じ規則で見る。入力の壊し方は各入口のテストが持つ。

const OPEN_STATES = new Set(['public', 'unknown']);

/** 比べるための要約。id は入力を壊しても変わらないものだけを比べる */
export function summaryOf(facts) {
  return {
    exposure: new Map(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure])),
    granted: new Set(facts.relations.filter((r) => r.type === 'grant').map((r) => r.from)),
    ids: new Set(facts.resources.map((r) => r.id)),
  };
}

/**
 * @param {ReturnType<typeof summaryOf>} base 壊す前の結果
 * @param {object} facts 壊したあとの正本
 * @returns {string[]} 弱まったところ。壊した結果リソース自体が読めなくなったものは、未読に残っていれば問わない
 */
export function weakened(base, facts) {
  const after = summaryOf(facts);
  const unread = (facts.meta.unreadModules ?? []).length > 0;
  const gone = (id) => !after.ids.has(id) && unread;
  const exposure = [...base.exposure].filter(([id, state]) => OPEN_STATES.has(state) && !OPEN_STATES.has(after.exposure.get(id)) && !gone(id)).map(([id, state]) => `${id}: ${state} → ${after.exposure.get(id) ?? '無し'}`);
  const grants = [...base.granted].filter((id) => !after.granted.has(id) && !gone(id)).map((id) => `${id}: 権限が消えた`);
  return [...exposure, ...grants];
}
