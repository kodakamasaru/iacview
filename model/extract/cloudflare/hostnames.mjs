import { refsOf } from '../plan.mjs';
import { EXTRACT_RULES, relation } from '../relation.mjs';

const usable = (value) => typeof value === 'string' && value !== '';
const listOf = (value) => (Array.isArray(value) ? value : []);

const hostOf = (value) => (usable(value) ? value.replace(/^[a-z]+:\/\//, '').split(/[/:]/)[0].toLowerCase() : null);

const covers = (pattern, host) => pattern === host || (pattern.startsWith('*.') && host.endsWith(pattern.slice(1)));
const matches = (a, b) => covers(a, b) || covers(b, a);

function protectedHosts(app) {
  const v = app.values ?? {};
  return [v.domain, ...listOf(v.self_hosted_domains), ...listOf(v.destinations).map((d) => d?.uri)].map(hostOf).filter(Boolean);
}

const SERVED_BY = Object.freeze({
  cloudflare_workers_custom_domain: { host: 'hostname', target: 'service' },
  cloudflare_workers_route: { host: 'pattern', target: 'script' },
  cloudflare_pages_domain: { host: 'name', target: 'project_name' },
  cloudflare_r2_custom_domain: { host: 'domain', target: 'bucket_name' },
  cloudflare_zero_trust_network_hostname_route: { host: 'hostname', target: 'tunnel_id' },
});

function servedHosts(r, index) {
  const v = r.values ?? {};
  if (r.type === 'cloudflare_zero_trust_tunnel_cloudflared_config') {
    const tunnels = refsOf(r.expressions?.tunnel_id, index);
    return listOf(v.config?.ingress).map((rule) => hostOf(rule?.hostname)).filter(Boolean).flatMap((host) => tunnels.map((target) => ({ host, target, part: r.address })));
  }
  const served = SERVED_BY[r.type];
  const host = served && hostOf(v[served.host]);
  return host ? refsOf(r.expressions?.[served.target], index).map((target) => ({ host, target, part: r.address })) : [];
}

function matchedTargets(hosts, served) {
  const all = served.flatMap((s) => hosts.filter((host) => matches(host, s.host)).map((host) => ({ ...s, exact: host === s.host })));
  const byTarget = Map.groupBy(all, (f) => f.target);
  return [...byTarget.values()].map((found) => found.find((m) => m.exact) ?? found[0]);
}

const APPLICATION = 'cloudflare_zero_trust_access_application';

export function protectedRelations(index, isTarget) {
  const resources = [...index.values()].filter((r) => r.mode === 'managed');
  const served = resources.flatMap((r) => servedHosts(r, index));
  return resources
    .filter((r) => r.type === APPLICATION)
    .flatMap((app) =>
      matchedTargets(protectedHosts(app), served.filter((s) => isTarget(s.target))).map(({ target, exact, part }) =>
        relation({ type: 'flow', from: app.address, to: target, ...(exact ? {} : { basis: 'inferred', rule: EXTRACT_RULES.valueInAttribute }), detail: { label: 'Access で保護' }, evidence: [{ text: 'ホスト名', address: app.address }, { text: 'ホスト名', address: part }], key: app.address }),
      ),
    );
}
