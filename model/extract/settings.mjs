// 抽出（設定の一覧）: 詳細パネルに出す「運用で見たい設定値」の形。どのクラウドでも同じ規則で値を文字にする。
// 何を読むか（項目と呼び方）は <クラウド名>/settings.mjs が決める。値を読む場所が種類ごとに違うので、抽出器に置く。
import { UNKNOWN } from './plan.mjs';

export const PENDING = '未確定';

/** @typedef {{ label: string, value: string, items?: string[], pending?: boolean }} Setting */

/** 値を文字にする。未確定は明示し、無い値は出さない（false は設定なので出す） */
export function settingValue(value, suffix = '') {
  if (value === UNKNOWN || (Array.isArray(value) && value.includes(null))) return { value: PENDING, pending: true };
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return { value: value ? '有効' : '無効' };
  if (Array.isArray(value)) return value.length ? { value: value.join(', '), items: value } : null;
  return typeof value === 'object' ? null : { value: `${value}${suffix}` };
}

/**
 * [項目名, 値, 単位] の並びから、値のあるものだけ Setting にする
 * @returns {Setting[]}
 */
export function settingRows(entries) {
  return entries.flatMap(([label, value, suffix]) => {
    const shown = settingValue(value, suffix);
    return shown ? [{ label, ...shown }] : [];
  });
}
