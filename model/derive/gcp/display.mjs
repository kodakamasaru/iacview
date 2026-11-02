// 表示器（GCP）: 種類ごとの表示名・分類・段・アイコン。図の見せ方だけで、判定はしない。行の形は aws/display.mjs と同じ。
// 転送ルールは variant ごとの行を引く（google_compute_forwarding_rule.internal など）。
import { SERVICE_DISPLAY } from './services.mjs';

/** 表示名の表に無い種類の呼び方 */
const shortType = (type) => type.replace(/^google_/, '');

// 索引の絞り込みの呼び方。outside はネットワークの外
const GCP_INDEX_FACETS = Object.freeze({
  accountKind: 'Project',
  labels: { place: 'VPC・サブネット', region: 'リージョン', account: 'プロジェクト', firewall: 'ファイアウォール', role: 'サービスアカウント' },
  outside: 'VPC外',
});

// IAM の主体の形（member の頭）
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
  // リソースではないノードのアイコン
  frameIcons: Object.freeze({ preset: 'gcp-iam', wildcard: 'gcp-iam', 'all-scope': 'gcp-iam' }),
  shortType,
  principal,
});
