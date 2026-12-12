import { recordsToPlan } from './stack.mjs';
import { secretPlaintexts } from './values.mjs';

const REMOVED_OPS = new Set(['delete', 'delete-replaced', 'discard', 'discard-replaced', 'remove-pending-replace', 'read-discard']);

function resourcesOfExport(doc) {
  const deployment = doc.deployment ?? doc.checkpoint?.latest;
  return { records: (deployment?.resources ?? []).filter((r) => !r.delete), version: deployment?.manifest?.version };
}

function recordOfStep({ op, oldState, newState }) {
  if (op === 'same') return { ...newState, outputs: newState.outputs ?? oldState?.outputs };
  return { ...newState, stale: oldState?.outputs };
}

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
