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

// IAM の主体の形。サービスアカウントだけ専用のアイコンにする
const GCP_MEMBER = /^(?:serviceAccount|user|group|domain|principal|principalSet|deleted|allUsers|allAuthenticatedUsers|projectOwner|projectEditor|projectViewer)\b/;

const principalIcon = (name) => (GCP_MEMBER.test(name) ? 'gcp-iam' : null);

export const gcpDisplay = Object.freeze({
  owns: (type) => type.startsWith('google_'),
  rows: SERVICE_DISPLAY,
  facets: GCP_INDEX_FACETS,
  // リソースではないノードのアイコン
  frameIcons: Object.freeze({ preset: 'gcp-iam', wildcard: 'gcp-iam', 'all-scope': 'gcp-iam' }),
  shortType,
  principalIcon,
});
