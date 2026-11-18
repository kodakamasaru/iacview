// 表示器: リソースを入れるアカウントとリージョンの枠を決める。
import { accountId, regionId as regionFrameId } from './ids.mjs';
import { cloudOf, isDetached } from './display.mjs';

const DEFAULT_ACCOUNT = 'default';

/**
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {string} region 主リージョン
 * @param {object[]} nodeResources 図に出すリソース
 * @param {string} mainCloud 最も多いクラウドの名前
 */
export function resourceFrames(f, region, nodeResources, mainCloud) {
  // アカウントの読めないリソースは、クラウドが違えば同じアカウントに入らないので別の枠にする
  // SaaS はクラウドの外にあるので、クラウドのアカウントの数や枠を変えない
  const placedResources = nodeResources.filter((r) => !isDetached(r.type));
  const framedResources = placedResources.length ? placedResources : nodeResources;
  const multiCloud = new Set(framedResources.map((r) => cloudOf(r.type))).size > 1;
  const accountOf = (r) => r.account ?? (multiCloud ? `${DEFAULT_ACCOUNT}:${cloudOf(r.type)}` : DEFAULT_ACCOUNT);
  const cloudAccounts = [...new Set(framedResources.map(accountOf))];
  const multiAccount = cloudAccounts.length > 1;
  const accounts = multiAccount ? [...new Set(nodeResources.map(accountOf))] : cloudAccounts;
  // アカウントが複数なら、同じリージョンでもアカウントごとに別の枠にする
  const regionKey = (account, name) => (multiAccount ? regionFrameId(account, name) : regionFrameId(name));
  // 主リージョンは最も多いクラウドのものなので、枠もそのクラウドのアカウントに置く
  const mainNode = nodeResources.find((r) => cloudOf(r.type) === mainCloud);
  const primaryAccount = accounts.includes(DEFAULT_ACCOUNT) ? DEFAULT_ACCOUNT : mainNode ? accountOf(mainNode) : accounts[0];
  const primaryRegionId = regionKey(primaryAccount, region);
  // リージョンの分からないリソースとグローバルなサービスは、自分のクラウドの主リージョンの枠に置く
  const regionNameOf = (r) => r.region ?? r.primaryRegion ?? region;
  const regionIdOf = (id) => {
    const r = f.resource(id);
    return r ? regionKey(accountOf(r), regionNameOf(r)) : primaryRegionId;
  };
  const regionFrames = [
    { id: primaryRegionId, name: region, account: primaryAccount },
    ...nodeResources.map((r) => ({ id: regionIdOf(r.id), name: regionNameOf(r), account: accountOf(r) })),
  ].filter((frame, i, all) => all.findIndex((x) => x.id === frame.id) === i);
  const accountIdOfRegion = new Map(regionFrames.map((frame) => [frame.id, accountId(frame.account)]));
  /** 枠の入れ子の一番外にアカウントを足す */
  const withAccounts = (view) => {
    if (!multiAccount) return view;
    const regions = view.nodes.filter((id) => accountIdOfRegion.has(id));
    return {
      ...view,
      nodes: [...new Set(regions.map((id) => accountIdOfRegion.get(id))), ...view.nodes],
      parents: { ...view.parents, ...Object.fromEntries(regions.map((id) => [id, accountIdOfRegion.get(id)])) },
    };
  };
  return { accounts, multiAccount, accountOf, primaryRegionId, regionIdOf, regionFrames, accountIdOfRegion, withAccounts };
}
