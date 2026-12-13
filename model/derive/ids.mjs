const REGION = 'region:';
const ACCOUNT = 'account:';
const TIER = 'tier:';
const SERVICE_FRAME = 'svc:';
const SCOPE = 'all:';
const UNKNOWN_SCOPE = 'unknown-in:';

export const regionId = (...parts) => `${REGION}${parts.join(':')}`;
export const isRegionId = (id) => id.startsWith(REGION);
export const accountId = (account) => `${ACCOUNT}${account}`;
export const tierId = (network, tier) => `${TIER}${network}:${tier}`;
export const isTierId = (id) => id.startsWith(TIER);
export const serviceFrameId = (placement, type) => `${SERVICE_FRAME}${placement}:${type}`;
export const isServiceFrameId = (id) => id.startsWith(SERVICE_FRAME);

export const scopeNodeId = (service) => `${SCOPE}${service}`;
export const isScopeId = (id) => id.startsWith(SCOPE);
export const scopeService = (id) => id.slice(SCOPE.length);
export const unknownScopeId = (service) => `${UNKNOWN_SCOPE}${service}`;
export const isUnknownScopeId = (id) => id.startsWith(UNKNOWN_SCOPE);
export const unknownScopeService = (id) => id.slice(UNKNOWN_SCOPE.length);
