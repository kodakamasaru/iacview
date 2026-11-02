// plan JSON（+ .tf のソース）からビューア用のモデルを作る入口。
//   IaC → 抽出器 → 正本 → 評価器 → 表示器
//   抽出器（extract/） : plan → 依存関係の正本（facts）。コードに書かれていることだけ
//   評価器（evaluate/）: facts → 指摘（findings）。「危ない」の判定だけ。任意で、ルールは差し替えられる
//   表示器（derive/ + viewer/）: facts + findings → 図。視点・枠・ラベル・推定した流れ。判定はしない
//   facts/ は正本を読むための共通の問い合わせ（評価器と表示器の両方が使う）
// 「どう解析したか」「何を問題とするか」「どう見せるか」の間に境界を置き、どれかを変えてもほかに影響しないようにしている。
import { extractFacts } from './extract/facts.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { deriveModel } from './derive/model.mjs';

/**
 * @param {object} plan 中間形（extract/iac/intermediate.mjs の形）
 * @param {Record<string, object>} [sources] scanStack() のコード片（キーはブロックのアドレス）
 * @param {{ locals?: object, dynamics?: object }} [options] scanStack() の locals と dynamic ブロック（参照を辿るのに使う）
 */
export function buildModel(plan, sources = {}, options = {}) {
  const facts = extractFacts(plan, sources, options);
  return deriveModel(facts, evaluate(facts));
}
