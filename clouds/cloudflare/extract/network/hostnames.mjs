import { refsOf, resourcesOfType } from '../../../../model/extract/plan/plan.mjs';
import { EXTRACT_RULES, relation } from '../../../../model/extract/relations/relation.mjs';

const usable = (value) => typeof value === 'string' && value !== '';
const listOf = (value) => (Array.isArray(value) ? value : []);

const hostOf = (value) => (usable(value) ? value.replace(/^[a-z]+:\/\//, '').split(/[/:]/)[0].toLowerCase() : null);

const covers = (pattern, host) => pattern === host || (pattern.startsWith('*.') && host.endsWith(pattern.slice(1)));
const matches = (a, b) => covers(a, b) || covers(b, a);
const coversSubdomains = (pattern, host) => pattern.startsWith('*.') && `.${host}`.endsWith(pattern.slice(1));

const APPLICATION = 'cloudflare_zero_trust_access_application';
const PROTECTED_ATTRIBUTES = ['domain', 'self_hosted_domains', 'destinations'];

function protectedHosts(app) {
  const v = app.values ?? {};
  return [v.domain, ...listOf(v.self_hosted_domains), ...listOf(v.destinations).flatMap((d) => [d?.uri, d?.hostname])].map(hostOf).filter(Boolean);
}

const hostsUnread = (app) => protectedHosts(app).length === 0 && PROTECTED_ATTRIBUTES.some((attr) => app.unknown?.[attr] != null && app.unknown[attr] !== false);

const SERVED_BY = Object.freeze({
  cloudflare_workers_custom_domain: { host: 'hostname', target: 'service' },
  cloudflare_workers_route: { host: 'pattern', target: 'script' },
  cloudflare_pages_domain: { host: 'name', target: 'project_name' },
  cloudflare_r2_custom_domain: { host: 'domain', target: 'bucket_name' },
  cloudflare_zero_trust_network_hostname_route: { host: 'hostname', target: 'tunnel_id' },
});

const PAGES = 'cloudflare_pages_project';
const pagesHost = (project) => (usable(project.values?.name) ? `${project.values.name.toLowerCase()}.pages.dev` : null);

function servedHosts(r, index) {
  const v = r.values ?? {};
  if (r.type === 'cloudflare_zero_trust_tunnel_cloudflared_config') {
    const tunnels = refsOf(r.expressions?.tunnel_id, index);
    return listOf(v.config?.ingress).map((rule) => hostOf(rule?.hostname)).filter(Boolean).flatMap((host) => tunnels.map((target) => ({ host, target, part: r.address })));
  }
  if (r.type === PAGES) {
    const host = pagesHost(r);
    return host ? [{ host, target: r.address, part: r.address, platform: true }] : [];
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

const managed = (index) => [...index.values()].filter((r) => r.mode === 'managed');

export function pagesGuarded(index, project) {
  const host = pagesHost(project);
  if (!host) return false;
  const patterns = resourcesOfType(index, APPLICATION).flatMap(protectedHosts);
  return patterns.some((p) => covers(p, host)) && patterns.some((p) => coversSubdomains(p, host));
}

function unguardedEntries(index, apps, served) {
  const guarded = apps.flatMap((app) => protectedHosts(app).map((pattern) => ({ pattern, app })));
  const unread = apps.filter(hostsUnread);
  return [...Map.groupBy(served.filter((s) => !s.platform), (s) => s.target).entries()].flatMap(([target, hosts]) => {
    const guardsOf = (s) => guarded.filter((g) => covers(g.pattern, s.host));
    const open = hosts.filter((s) => !guardsOf(s).length);
    const guards = [...new Set(hosts.flatMap((s) => guardsOf(s).map((g) => g.app.address)))];
    if (!open.length || !guards.length) return [];
    return [
      relation({
        type: 'unguarded-entry',
        from: target,
        to: target,
        detail: { hosts: [...new Set(open.map((s) => s.host))].toSorted(), ...(unread.length ? { unread: true } : {}) },
        evidence: [...open.map((s) => ({ text: 'ホスト名', address: s.part })), ...[...guards, ...unread.map((a) => a.address)].map((address) => ({ text: 'Access アプリケーション', address }))],
        key: target,
      }),
    ];
  });
}

export function protectedRelations(index, isTarget) {
  const resources = managed(index);
  const served = resources.flatMap((r) => servedHosts(r, index)).filter((s) => isTarget(s.target));
  const apps = resources.filter((r) => r.type === APPLICATION);
  const flows = apps.flatMap((app) =>
    matchedTargets(protectedHosts(app), served).map(({ target, exact, part }) =>
      relation({ type: 'flow', from: app.address, to: target, ...(exact ? {} : { basis: 'inferred', rule: EXTRACT_RULES.valueInAttribute }), detail: { label: 'Access で保護' }, evidence: [{ text: 'ホスト名', address: app.address }, { text: 'ホスト名', address: part }], key: app.address }),
    ),
  );
  return [...flows, ...unguardedEntries(index, apps, served)];
}
