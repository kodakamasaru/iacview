// 抽出（既定の読み方）: 配線の読み方を個別に持たない種類でも、書かれた参照から置き場所と線を読む。

import { allRefsOf, refsOf } from './plan.mjs';
import { relation } from './relation.mjs';

/** 式のどこかで指している、指定の種類のリソース */
export function referencedOfType(resource, index, types) {
  return allRefsOf(resource.expressions, index).filter((a) => types.includes(index.get(a).type));
}

/**
 * 設定で直接参照しているノードへの線。向きは参照元 → 参照先で、ラベルは「参照」
 * @param {object[]} nodes 線を引く元のリソース
 * @param {(address: string) => boolean} isTarget 線を引いてよい相手
 */
export function referenceFlows(nodes, index, isTarget) {
  return nodes.flatMap((r) =>
    [...new Set(allRefsOf(r.expressions, index))]
      .filter((to) => to !== r.address && isTarget(to))
      .map((to) => relation({ type: 'flow', from: r.address, to, detail: { label: '参照' }, evidence: [{ text: '設定の参照', address: r.address }], key: r.address })),
  );
}

/**
 * 別のリソースや属性に書かれた配線を、表で読む。
 *   { type, from, to, label }  type のリソースの from の属性 → to の属性。'self' はそのリソース自身。
 *   'a>b' は a が指すリソースの b の属性、'*' はそのリソースが書いている参照のすべて（部品を経由して本体に届くとき）
 * @param {Array<{ type: string, from: string, to: string, label: string }>} table
 */
export function tableFlows(table, index, isTarget) {
  const ends = (r, attr) => (attr === 'self' ? [r.address] : refsAlong(r, attr, index));
  return table.flatMap(({ type, from, to, label }) =>
    [...index.values()]
      .filter((r) => r.type === type && r.mode === 'managed')
      .flatMap((r) =>
        ends(r, from).flatMap((source) =>
          ends(r, to)
            .filter((target) => target !== source && isTarget(source) && isTarget(target))
            .map((target) => relation({ type: 'flow', from: source, to: target, detail: { label }, evidence: [{ text: label, address: r.address }], key: r.address })),
        ),
      ),
  );
}

function refsUnder(resource, path, index) {
  if (path === '*') return allRefsOf(resource.expressions, index);
  const [top, ...rest] = path.split('.');
  return rest.length ? allRefsOf(resource.expressions?.[top], index) : refsOf(resource.expressions?.[top], index);
}

function refsAlong(resource, path, index) {
  const [first, ...hops] = path.split('>');
  return hops.reduce((found, hop) => found.flatMap((a) => refsUnder(index.get(a), hop, index)), refsUnder(resource, first, index));
}
