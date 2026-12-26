import { allRefsOf, valueAt, UNKNOWN } from '../../../../model/extract/plan/plan.mjs';
import { relation } from '../../../../model/extract/relations/relation.mjs';
import { isNodeResource } from '../types/catalog.mjs';
import { portRange } from './network.mjs';
import { LOAD_BALANCER_PARTS } from '../types/services.mjs';
import { ALL_PROTOCOLS, CIDR } from '../../../../model/schema.mjs';

export const FORWARDING_RULES = ['google_compute_forwarding_rule', 'google_compute_global_forwarding_rule'];

function backendsOf(rule, index) {
  const seen = new Set([rule.address]);
  const walk = (r) =>
    allRefsOf(r.expressions, index).flatMap((a) => {
      if (seen.has(a)) return [];
      seen.add(a);
      const next = index.get(a);
      if (isNodeResource(next)) return [a];
      return LOAD_BALANCER_PARTS.has(next.type) ? walk(next) : [];
    });
  return walk(rule);
}

const NOT_BACKEND = new Set(['network', 'identity']);

const LABEL_OF_TYPE = Object.freeze({ google_compute_security_policy: '適用' });

export function loadBalancerFlows(index, roleOf) {
  return [...index.values()]
    .filter((r) => FORWARDING_RULES.includes(r.type) && isNodeResource(r))
    .flatMap((rule) =>
      backendsOf(rule, index)
        .filter((to) => !NOT_BACKEND.has(roleOf(index.get(to))))
        .map((to) => {
          const label = LABEL_OF_TYPE[index.get(to).type] ?? 'バックエンド';
          return relation({ type: 'flow', from: rule.address, to, detail: { label }, evidence: [{ text: label, address: rule.address }], key: rule.address });
        }),
    );
}

function listenedPorts(r) {
  const protocol = (r.values.ip_protocol ?? 'tcp').toLowerCase();
  if (r.values.all_ports === true) return [{ protocol: ALL_PROTOCOLS }];
  const written = [r.values.port_range, ...(r.values.ports ?? [])].filter((p) => typeof p === 'string' && p !== '');
  return written.length ? written.map((p) => ({ protocol, ...portRange(p) })) : [{ protocol: ALL_PROTOCOLS }];
}

// https://github.com/hashicorp/terraform-provider-google/blob/main/website/docs/r/compute_forwarding_rule.html.markdown
const PRIVATE_SERVICE_CONNECT_SCHEME = '';
const DEFAULT_SCHEME = 'EXTERNAL';
const EXTERNAL_SCHEME_PREFIX = 'EXTERNAL';

export function listensExternally(r) {
  const scheme = valueAt(r, 'load_balancing_scheme');
  if (scheme === UNKNOWN) return null;
  if (scheme === PRIVATE_SERVICE_CONNECT_SCHEME) return false;
  return (scheme ?? DEFAULT_SCHEME).startsWith(EXTERNAL_SCHEME_PREFIX);
}

export function listenerRelations(index) {
  return [...index.values()]
    .filter((r) => FORWARDING_RULES.includes(r.type) && isNodeResource(r) && listensExternally(r) === true)
    .flatMap((r) => [
      relation({ type: 'in-firewall', from: r.address, to: r.address, evidence: [{ address: r.address }] }),
      ...listenedPorts(r).map((ports, n) => {
        const rule = `${r.address}#${n}`;
        return relation({ type: 'firewall-allow', from: CIDR.of('0.0.0.0/0'), to: r.address, detail: { rule, ports, cidr: '0.0.0.0/0' }, evidence: [{ address: r.address }], key: rule });
      }),
    ]);
}
