import { valueAt } from '../../../model/extract/plan/plan.mjs';
import { settingRows } from '../../../model/extract/settings.mjs';

const OWNS = /^datadog_/;
const ACCOUNT = 'Datadog';
const REGION = 'グローバル';

const SETTINGS = Object.freeze([['種類', 'type'], ['クエリ', 'query'], ['優先度', 'priority'], ['目標', 'thresholds.0.target']]);

function settingsOf(r) {
  const settings = settingRows(SETTINGS.map(([label, path]) => [label, valueAt(r, path)]));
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
  region: () => REGION,
  account: () => ACCOUNT,
  primaryRegion: () => REGION,
  accountAliases: () => ({}),
  prepare: (index) => index,
  context: () => null,
  relations: () => [],
  unreadIdentities: () => [],
  exposure: () => ({ states: new Map(), accesses: [] }),
  settings: settingsOf,
});
