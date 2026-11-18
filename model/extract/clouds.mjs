// 抽出（クラウド）: 種類の頭で、解釈するクラウドを選ぶ。クラウドを足すときは、ここに 1 行足す。
// 1 つの plan に複数のクラウドが混ざっていてよい。各クラウドは自分の種類だけを解釈する。
//
// クラウドの形（<クラウド名>/cloud.mjs を参照）:
//   owns(type)                      この種類を解釈するか
//   detached                        クラウドのアカウントとリージョンの外にある SaaS か（任意）
//   reads(type)                     抽出器が読む種類か。読まない種類は未対応として件数を残す
//   isNode(r) role(r) variant(r) networkOnly(r) offPath(r) displayName(r) service(type) factValues(r)
//   structural                      ノードでなくても、置き場所を決めるのに残す種類
//   region(r, plan) account(plan, providerKey, r) primaryRegion(plan, index) accountAliases(plan)
//   identifierAttrs                 id、name、url のほかに、実体を指す値が入る属性（任意）
//   prepare(index)                  種類の別名をそろえ、文字列の参照を解決する
//   context(index, sources, secrets, localTexts)  このクラウドの解釈で共有する情報（localTexts は locals の値のコード。キーはモジュールのアドレス）
//   relations({ index, ctx, sources, nodes })   置き場所・権限・配線の関係
//   exposure({ index, ctx, nodes, relations })  { states: Map, accesses: [] }
//   settings(r, { index, ctx, sources })  { summary, settings, trustedBy? }
import { awsCloud } from './aws/cloud.mjs';
import { azureCloud } from './azure/cloud.mjs';
import { datadogCloud } from './datadog/cloud.mjs';
import { gcpCloud } from './gcp/cloud.mjs';
import { isToolType } from './iac/tools.mjs';

export const CLOUDS = Object.freeze([awsCloud, gcpCloud, azureCloud, datadogCloud]);

// どのクラウドの種類でもないリソース。図には出さず、未対応として件数を残す。クラウドの実体を持たない IaC の道具は数えない
export const NO_CLOUD = Object.freeze({
  reads: isToolType,
  isNode: () => false,
  role: () => undefined,
  variant: () => undefined,
  networkOnly: () => false,
  offPath: () => false,
  displayName: (r) => r.name,
  service: () => null,
  factValues: () => ({}),
  structural: new Set(),
  region: () => null,
  account: () => null,
  primaryRegion: () => 'リージョン不明',
  settings: () => ({ summary: '', settings: [] }),
});

export const cloudOf = (type) => CLOUDS.find((c) => c.owns(type)) ?? NO_CLOUD;
export const isNodeResource = (r) => cloudOf(r.type).isNode(r);
export const displayNameOf = (r) => cloudOf(r.type).displayName(r);
