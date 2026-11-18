// 表示器: 図にだけあるノードの ID。リソースや正本の端点ではなく、枠や行き先を表す。
const REGION = 'region:';
const ACCOUNT = 'account:';
const TIER = 'tier:';
const SERVICE_FRAME = 'svc:';
const SCOPE = 'all:';

export const regionId = (...parts) => `${REGION}${parts.join(':')}`;
export const isRegionId = (id) => id.startsWith(REGION);
export const accountId = (account) => `${ACCOUNT}${account}`;
export const tierId = (network, tier) => `${TIER}${network}:${tier}`;
export const isTierId = (id) => id.startsWith(TIER);
export const serviceFrameId = (placement, type) => `${SERVICE_FRAME}${placement}:${type}`;
export const isServiceFrameId = (id) => id.startsWith(SERVICE_FRAME);

/** 全リソース許可の行き先のノード ID（サービス全体 / 全体） */
export const scopeNodeId = (service) => `${SCOPE}${service}`;
export const isScopeId = (id) => id.startsWith(SCOPE);
export const scopeService = (id) => id.slice(SCOPE.length);
