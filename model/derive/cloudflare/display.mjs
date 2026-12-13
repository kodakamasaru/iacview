import { SERVICE_DISPLAY } from './services.mjs';

const shortType = (type) => type.replace(/^cloudflare_/, '');

const CLOUDFLARE_INDEX_FACETS = Object.freeze({
  accountKind: 'Account',
  labels: { place: '配置', region: 'リージョン', account: 'アカウント', firewall: 'ファイアウォール', role: 'ID' },
  outside: '配置なし',
});

export const cloudflareDisplay = Object.freeze({
  name: 'cloudflare',
  owns: (type) => type.startsWith('cloudflare_'),
  rows: SERVICE_DISPLAY,
  facets: CLOUDFLARE_INDEX_FACETS,
  frameIcons: Object.freeze({ preset: 'cloudflare-fundamentals', wildcard: 'cloudflare-fundamentals', 'permission-scope': 'cloudflare-fundamentals' }),
  shortType,
  principal: () => null,
});
