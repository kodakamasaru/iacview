import { ALL_PROTOCOLS, CIDR } from '../../../../model/schema.mjs';
import { refsOf, resourcesOfType, UNKNOWN } from '../../../../model/extract/plan/plan.mjs';
import { relation } from '../../../../model/extract/relations/relation.mjs';
import { pagesGuarded } from './hostnames.mjs';

const PUBLIC_ENTRIES = new Set([
  'cloudflare_zone',
  'cloudflare_load_balancer',
  'cloudflare_spectrum_application',
  'cloudflare_dns_firewall',
  'cloudflare_web3_hostname',
  'cloudflare_custom_hostname',
  'cloudflare_pages_project',
  'cloudflare_stream_live_input',
  'cloudflare_calls_sfu_app',
  'cloudflare_calls_turn_app',
  'cloudflare_moq_relay',
  'cloudflare_zero_trust_access_application',
  'cloudflare_zero_trust_access_ai_controls_mcp_portal',
  'cloudflare_zero_trust_gateway_proxy_endpoint',
  'cloudflare_zero_trust_dns_location',
]);

const HTTP_PORTS = Object.freeze([{ protocol: 'tcp', from: 80, to: 80 }, { protocol: 'tcp', from: 443, to: 443 }]);
const ANY_PORTS = Object.freeze([{ protocol: ALL_PROTOCOLS }]);
const NOT_HTTP = new Set(['cloudflare_spectrum_application', 'cloudflare_dns_firewall', 'cloudflare_calls_sfu_app', 'cloudflare_calls_turn_app', 'cloudflare_moq_relay', 'cloudflare_zero_trust_gateway_proxy_endpoint', 'cloudflare_zero_trust_dns_location', 'cloudflare_stream_live_input']);
const portsOf = (r) => (NOT_HTTP.has(r.type) ? ANY_PORTS : HTTP_PORTS);

const OUTBOUND_ONLY = new Set(['cloudflare_zero_trust_tunnel_cloudflared', 'cloudflare_zero_trust_tunnel_warp_connector']);

const NOT_ADDRESSED = new Set(['cloudflare_workers_kv_namespace', 'cloudflare_d1_database', 'cloudflare_queue', 'cloudflare_hyperdrive_config', 'cloudflare_workflow', 'cloudflare_secrets_store']);

function readAt(r, path) {
  const keys = path.split('.');
  let mask = r.unknown;
  let value = r.values;
  for (const k of keys) {
    if (mask === true) return UNKNOWN;
    mask = mask?.[k];
    value = value?.[k];
  }
  return mask === true ? UNKNOWN : value;
}

const endpoint = (target, address, text) => ({ target, via: 'endpoint', ports: [], basis: 'declared', evidence: [{ text, address }] });

function switchedOn(parts, attr, fallback) {
  const states = parts.map((part) => ({ part, value: readAt(part, attr) }));
  const on = states.find((s) => s.value === true || (s.value === undefined && fallback));
  if (on) return { state: 'public', part: on.part };
  if (states.some((s) => s.value === UNKNOWN)) return { state: 'unknown' };
  return states.length ? { state: 'private' } : null;
}

function partsOf(index, type, attr, target) {
  return resourcesOfType(index, type).filter((part) => refsOf(part.expressions?.[attr], index).includes(target));
}

function workerAccess(r, index) {
  if (r.type === 'cloudflare_worker') {
    const enabled = readAt(r, 'subdomain.enabled');
    if (enabled === true) return { state: 'public', access: endpoint(r.address, r.address, 'workers.dev') };
    return { state: enabled === false ? 'private' : 'unknown' };
  }
  const decided = switchedOn(partsOf(index, 'cloudflare_workers_script_subdomain', 'script_name', r.address), 'enabled', false);
  if (!decided) return { state: 'unknown' };
  return decided.part ? { state: 'public', access: endpoint(r.address, decided.part.address, 'workers.dev') } : { state: decided.state };
}

function bucketAccess(r, index) {
  const decided = switchedOn(partsOf(index, 'cloudflare_r2_managed_domain', 'bucket_name', r.address), 'enabled', true) ?? { state: 'private' };
  return decided.part ? { state: 'public', access: endpoint(r.address, decided.part.address, 'r2.dev') } : { state: decided.state };
}

function accessOf(r, index) {
  if (r.type === 'cloudflare_pages_project' && pagesGuarded(index, r)) return { state: 'private' };
  if (PUBLIC_ENTRIES.has(r.type)) return { state: 'public', access: endpoint(r.address, r.address, '公開エンドポイント') };
  if (OUTBOUND_ONLY.has(r.type) || NOT_ADDRESSED.has(r.type)) return { state: 'private' };
  if (r.type === 'cloudflare_workers_script' || r.type === 'cloudflare_worker') return workerAccess(r, index);
  if (r.type === 'cloudflare_r2_bucket') return bucketAccess(r, index);
  return null;
}

function decidedOf(index, nodes) {
  return nodes.flatMap((r) => {
    const access = accessOf(r, index);
    return access ? [[r.address, access.access ? { ...access, access: { ...access.access, ports: portsOf(r) } } : access]] : [];
  });
}

const EVERYWHERE = '0.0.0.0/0';

export function listenerRelations(index, nodes) {
  return decidedOf(index, nodes)
    .filter(([, { access }]) => access)
    .flatMap(([target, { access }]) => [
      relation({ type: 'in-firewall', from: target, to: target, evidence: access.evidence }),
      ...access.ports.map((ports, n) => {
        const rule = `${target}#${n}`;
        return relation({ type: 'firewall-allow', from: CIDR.of(EVERYWHERE), to: target, detail: { rule, ports, cidr: EVERYWHERE }, evidence: access.evidence, key: rule });
      }),
    ]);
}

export function exposureOf({ index, nodes }) {
  const decided = decidedOf(index, nodes);
  return {
    states: new Map(decided.map(([id, { state }]) => [id, state])),
    accesses: decided.flatMap(([, { access }]) => (access ? [access] : [])),
  };
}
