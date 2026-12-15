import { SERVICE_DISPLAY } from './services.mjs';

const shortType = (type) => type.replace(/^cloudflare_/, '');

const CLOUDFLARE_INDEX_FACETS = Object.freeze({
  accountKind: 'Account',
  labels: { place: '配置', region: 'リージョン', account: 'アカウント', firewall: 'ファイアウォール', role: 'ID' },
  outside: '配置なし',
});

const KIND_OF_RULE = new Map(Object.entries({
  everyone: '全員',
  email: 'メールアドレス',
  email_domain: 'メールのドメイン',
  email_list: 'メールアドレスの一覧',
  ip: 'IP アドレス',
  ip_list: 'IP アドレスの一覧',
  group: 'Access グループ',
  service_token: 'サービストークン',
  any_valid_service_token: '有効なサービストークン',
  certificate: 'クライアント証明書',
  common_name: '証明書の名前',
  geo: '国',
  login_method: 'ログイン方法',
  device_posture: 'デバイスの状態',
  auth_method: '認証の方法',
  github_organization: 'GitHub の組織',
  gsuite: 'Google Workspace のグループ',
  azure_ad: 'Entra ID のグループ',
  okta: 'Okta のグループ',
  saml: 'SAML の属性',
  oidc: 'OIDC のクレーム',
  external_evaluation: '外部の評価',
  auth_context: '認証のコンテキスト',
  linked_app_token: '連携アプリのトークン',
  cloudflare_account_member: 'アカウントのメンバー',
  service_token_tag: 'サービストークンのタグ',
  user_risk_score: 'ユーザーのリスク',
  unread: '読めない条件',
}));

function principal(name) {
  const kind = KIND_OF_RULE.get(name.match(/^\w+/)?.[0]);
  return kind ? { kind, icon: 'cloudflare-access' } : null;
}

export const cloudflareDisplay = Object.freeze({
  name: 'cloudflare',
  owns: (type) => type.startsWith('cloudflare_'),
  rows: SERVICE_DISPLAY,
  facets: CLOUDFLARE_INDEX_FACETS,
  frameIcons: Object.freeze({ preset: 'cloudflare-fundamentals', wildcard: 'cloudflare-fundamentals', 'permission-scope': 'cloudflare-fundamentals' }),
  shortType,
  principal,
});
