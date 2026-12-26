import { accountId, regionId as regionFrameId } from './ids.mjs';
import { cloudOf, isDetached } from '../display.mjs';

const DEFAULT_ACCOUNT = 'default';

export function resourceFrames(f, region, nodeResources, mainCloud) {
  const placedResources = nodeResources.filter((r) => !isDetached(r.type));
  const framedResources = placedResources.length ? placedResources : nodeResources;
  const multiCloud = new Set(framedResources.map((r) => cloudOf(r.type))).size > 1;
  const accountOf = (r) => r.account ?? (multiCloud ? `${DEFAULT_ACCOUNT}:${cloudOf(r.type)}` : DEFAULT_ACCOUNT);
  const cloudAccounts = [...new Set(framedResources.map(accountOf))];
  const multiAccount = cloudAccounts.length > 1;
  const accounts = multiAccount ? [...new Set(nodeResources.map(accountOf))] : cloudAccounts;
  const regionKey = (account, name) => (multiAccount ? regionFrameId(account, name) : regionFrameId(name));
  const mainNode = nodeResources.find((r) => cloudOf(r.type) === mainCloud);
  const primaryAccount = accounts.includes(DEFAULT_ACCOUNT) ? DEFAULT_ACCOUNT : mainNode ? accountOf(mainNode) : accounts[0];
  const primaryRegionId = regionKey(primaryAccount, region);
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
