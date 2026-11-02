// 入口（Pulumi）: pulumi stack export（適用済みの状態）と pulumi preview --json（これからの計画）。
import { recordsToPlan } from './stack.mjs';
import { secretPlaintexts } from './values.mjs';

// preview で、できあがりの状態に残らない手順
const REMOVED_OPS = new Set(['delete', 'delete-replaced', 'discard', 'discard-replaced', 'remove-pending-replace', 'read-discard']);

function resourcesOfExport(doc) {
  const deployment = doc.deployment ?? doc.checkpoint?.latest;
  return { records: (deployment?.resources ?? []).filter((r) => !r.delete), version: deployment?.manifest?.version };
}

/** 変更の無いリソースの出力は前の状態にある。更新するリソースの前の出力は、入力より弱い */
function recordOfStep({ op, oldState, newState }) {
  if (op === 'same') return { ...newState, outputs: newState.outputs ?? oldState?.outputs };
  return { ...newState, stale: oldState?.outputs };
}

/** 既定のプロバイダは preview の手順に出ない。設定（aws:region など）は doc.config にある */
function defaultProviders(steps, config = {}) {
  const urns = new Set(steps.map((s) => s.newState.provider?.split('::').slice(0, 4).join('::')).filter((urn) => urn?.split('::')[3]?.startsWith('default')));
  return [...urns].map((urn) => {
    const pkg = urn.split('::')[2].split(':').at(-1);
    const inputs = Object.entries(config).filter(([k]) => k.startsWith(`${pkg}:`)).map(([k, v]) => [k.slice(pkg.length + 1), v]);
    return { urn, type: `pulumi:providers:${pkg}`, inputs: Object.fromEntries(inputs) };
  });
}

function resourcesOfPreview(doc) {
  const steps = doc.steps.filter((s) => s.newState && !REMOVED_OPS.has(s.op));
  // 変更の無いリソースは --show-sames を付けないと出ない
  const hidden = (doc.changeSummary?.same ?? 0) - steps.filter((s) => s.op === 'same').length;
  return { records: [...defaultProviders(steps, doc.config), ...steps.map(recordOfStep)], unreadModules: hidden > 0 ? [`変更なし ${hidden} 件（--show-sames 未指定）`] : [] };
}

export const pulumi = Object.freeze({
  id: 'pulumi',
  detect: ({ doc }) => Boolean(doc?.deployment || doc?.checkpoint?.latest || (Array.isArray(doc?.steps) && doc.changeSummary)),
  read({ doc }) {
    const sensitive_strings = secretPlaintexts(doc);
    if (Array.isArray(doc.steps)) {
      const { records, unreadModules } = resourcesOfPreview(doc);
      return { plan: { ...recordsToPlan(records, { generatedFrom: 'pulumi preview --json' }), sensitive_strings }, sources: {}, unreadModules };
    }
    const { records, version } = resourcesOfExport(doc);
    return { plan: { ...recordsToPlan(records, { generatedFrom: 'pulumi stack export', version }), sensitive_strings }, sources: {} };
  },
});
