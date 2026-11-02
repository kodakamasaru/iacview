// 表示器（Datadog）: 種類ごとの表示名と分類。製品のアイコンは持たない。
const monitoring = (kind) => ({ family: 'Datadog', kind, category: 'security', stage: 'support', section: 'other' });

const DATADOG_DISPLAY = Object.freeze({
  datadog_monitor: monitoring('Datadog モニター'),
  datadog_service_level_objective: monitoring('Datadog SLO'),
  datadog_dashboard: monitoring('Datadog ダッシュボード'),
  datadog_dashboard_json: monitoring('Datadog ダッシュボード'),
  datadog_synthetics_test: monitoring('Datadog Synthetics'),
});

export const datadogDisplay = Object.freeze({
  name: 'datadog',
  detached: true,
  owns: (type) => type.startsWith('datadog_'),
  rows: DATADOG_DISPLAY,
  facets: Object.freeze({ accountKind: 'Account', labels: { place: '配置', region: 'リージョン', account: 'アカウント', firewall: 'ファイアウォール', role: 'ロール' }, outside: '配置なし' }),
  frameIcons: Object.freeze({}),
  shortType: (type) => type.replace(/^datadog_/, ''),
  principal: () => undefined,
});
