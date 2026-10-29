// plan JSON（+ .tf のソース）からビューア用のモデルを作る入口。
//   抽出（extract/）: plan → 依存関係の正本（facts）。コードに書かれていることだけ
//   導出（derive/） : facts → モデル。視点・枠・ラベル・推定した流れ・警告
// 「どう解析したか」と「どう見せるか」の間に正本を置いて、どちらかを変えてももう片方に影響しないようにしている。
import { extractFacts } from './extract/facts.mjs';
import { deriveModel } from './derive/model.mjs';

/**
 * @param {object} plan terraform show -json の出力
 * @param {Record<string, object>} [sources] scanStack() のコード片（キーはブロックのアドレス）
 * @param {{ locals?: object, dynamics?: object }} [options] scanStack() の locals と dynamic ブロック（参照を辿るのに使う）
 */
export function buildModel(plan, sources = {}, options = {}) {
  return deriveModel(extractFacts(plan, sources, options));
}
