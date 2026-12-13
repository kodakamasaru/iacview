import { SERVICE_DISPLAY } from './services.mjs';

const shortType = (type) => type.replace(/^google_/, '');

const GCP_INDEX_FACETS = Object.freeze({
  accountKind: 'Project',
  labels: { place: 'VPC・サブネット', region: 'リージョン', account: 'プロジェクト', firewall: 'ファイアウォール', role: 'サービスアカウント' },
  outside: 'VPC外',
});

const KIND_OF_MEMBER = new Map(Object.entries({
  serviceAccount: 'サービスアカウント',
  user: 'ユーザー',
  group: 'グループ',
  domain: 'ドメイン',
  principal: '外部 ID',
  principalSet: '外部 ID の集合',
  deleted: '削除済みの主体',
  allUsers: '全ユーザー',
  allAuthenticatedUsers: '認証済みの全ユーザー',
  projectOwner: 'プロジェクトのオーナー',
  projectEditor: 'プロジェクトの編集者',
  projectViewer: 'プロジェクトの閲覧者',
}));

function principal(name) {
  const kind = KIND_OF_MEMBER.get(name.match(/^\w+/)?.[0]);
  return kind ? { kind, icon: 'gcp-iam' } : null;
}

export const gcpDisplay = Object.freeze({
  policyUrl: () => 'https://cloud.google.com/iam/docs/roles-permissions',
  name: 'gcp',
  owns: (type) => type.startsWith('google_'),
  rows: SERVICE_DISPLAY,
  facets: GCP_INDEX_FACETS,
  frameIcons: Object.freeze({ preset: 'gcp-iam', wildcard: 'gcp-iam', 'permission-scope': 'gcp-iam' }),
  shortType,
  principal,
});
