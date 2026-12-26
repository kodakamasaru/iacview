import { refsOf } from '../../../../model/extract/plan/plan.mjs';
import { isSupportedType } from './catalog.mjs';

export const REGION = 'グローバル';

const usable = (value) => typeof value === 'string' && value !== '';

const ownAccount = (r) => [r.values?.account_id, r.values?.account?.id].find(usable);

function zoneAccount(r, index) {
  const zones = refsOf(r.expressions?.zone_id, index).map((address) => index.get(address)).filter((zone) => zone.type === 'cloudflare_zone');
  return zones.map(ownAccount).find(usable);
}

export function withAccounts(index) {
  const resources = [...index.values()].filter((r) => isSupportedType(r.type));
  const written = [...new Set(resources.map(ownAccount).filter(usable))];
  const sole = written.length === 1 ? written[0] : null;
  return new Map(
    [...index.entries()].map(([address, r]) => {
      if (!isSupportedType(r.type)) return [address, r];
      const account = ownAccount(r) ?? zoneAccount(r, index) ?? sole;
      return [address, account ? { ...r, cloudflareAccount: account } : r];
    }),
  );
}

export const resourceAccount = (plan, providerKey, r) => r?.cloudflareAccount ?? null;
