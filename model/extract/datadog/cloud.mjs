// 抽出（Datadog）: 監視の SaaS。ネットワークにも権限にも入らないので、ノードと設定だけを読む。
import { UNKNOWN, valueAt } from '../plan.mjs';

const OWNS = /^datadog_/;
const PENDING = '未確定';
const ACCOUNT = 'Datadog';
const REGION = 'グローバル';

// 項目名と属性のパス
const SETTINGS = Object.freeze([['種類', 'type'], ['クエリ', 'query'], ['優先度', 'priority'], ['目標', 'thresholds.0.target']]);

function settingOf([label, path], r) {
  const value = valueAt(r, path);
  if (value === UNKNOWN) return [{ label, value: PENDING, pending: true }];
  return ['string', 'number'].includes(typeof value) && value !== '' ? [{ label, value: String(value) }] : [];
}

function settingsOf(r) {
  const settings = SETTINGS.flatMap((row) => settingOf(row, r));
  return { summary: settings[0]?.value ?? '', settings };
}

export const datadogCloud = Object.freeze({
  detached: true,
  owns: (type) => OWNS.test(type),
  reads: (type) => OWNS.test(type),
  isNode: (r) => r.mode === 'managed' && OWNS.test(r.type),
  role: () => undefined,
  variant: () => undefined,
  networkOnly: () => false,
  offPath: () => true,
  displayName: (r) => r.values.name ?? r.values.title ?? r.name,
  service: () => 'datadog',
  factValues: () => ({}),
  structural: new Set(),
  // クラウドのアカウントとリージョンの外にある。主リージョンの枠に入らないよう、自分の枠を持つ
  region: () => REGION,
  account: () => ACCOUNT,
  primaryRegion: () => REGION,
  accountAliases: () => ({}),
  prepare: (index) => index,
  context: () => null,
  relations: () => [],
  exposure: () => ({ states: new Map(), accesses: [] }),
  settings: settingsOf,
});
