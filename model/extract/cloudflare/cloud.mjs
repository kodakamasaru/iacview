import { referenceFlows, tableFlows } from '../links.mjs';
import { displayName, isNodeResource, isOffPath, isSupportedType, readsType, roleOf, serviceOf } from './catalog.mjs';
import { exposureOf, listenerRelations } from './exposure.mjs';
import { grantRelations } from './grants.mjs';
import { protectedRelations } from './hostnames.mjs';
import { withNamedRefs } from './literals.mjs';
import { REGION, resourceAccount, withAccounts } from './location.mjs';
import { schemaSensitive } from './sensitive.mjs';
import { CONNECTIONS } from './services.mjs';
import { settingsOf } from './settings.mjs';

const MEMBERSHIP_TYPES = new Set(['cloudflare_zone']);

function relations({ index, nodes, isNode }) {
  const isTarget = (address) => isNode(index.get(address));
  const wired = [...tableFlows(CONNECTIONS, index, isTarget), ...protectedRelations(index, isTarget)];
  const pairOf = (r) => [r.from, r.to].sort().join('|');
  const known = new Set(wired.map(pairOf));
  const isReferenced = (address) => isTarget(address) && !MEMBERSHIP_TYPES.has(index.get(address).type);
  return [...wired, ...referenceFlows(nodes, index, isReferenced).filter((r) => !known.has(pairOf(r))), ...grantRelations(index), ...listenerRelations(index, nodes)];
}

function factValues(r) {
  const name = r.values.name;
  return typeof name === 'string' ? { name } : {};
}

export const cloudflareCloud = Object.freeze({
  owns: isSupportedType,
  reads: readsType,
  isNode: isNodeResource,
  role: roleOf,
  variant: () => undefined,
  networkOnly: () => false,
  offPath: isOffPath,
  displayName,
  service: serviceOf,
  factValues,
  structural: new Set(),
  region: (r) => (isSupportedType(r.type) ? REGION : null),
  account: resourceAccount,
  primaryRegion: () => REGION,
  accountAliases: () => ({}),
  prepare: (index) => withNamedRefs(withAccounts(index)),
  context: () => null,
  relations,
  exposure: exposureOf,
  unreadIdentities: () => [],
  settings: settingsOf,
  schemaSensitive,
});
