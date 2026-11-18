// 抽出（ロードバランサー、GCP）: 転送ルールが本体で、プロキシ・URL マップ・バックエンドサービスは部品。
// 部品をたどって、届く先のノードを読む。受けるポートは、転送ルールに書かれている。
import { allRefsOf, valueAt, UNKNOWN } from '../plan.mjs';
import { relation } from '../relation.mjs';
import { isNodeResource } from './catalog.mjs';
import { portRange } from './network.mjs';
import { LOAD_BALANCER_PARTS } from './services.mjs';
import { ALL_PROTOCOLS, CIDR } from '../../schema.mjs';

export const FORWARDING_RULES = ['google_compute_forwarding_rule', 'google_compute_global_forwarding_rule'];

/** 部品をたどって着いたノード */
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

// 線にしない相手。置き場所と権限は別の関係で表す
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

/** 転送ルールが受けるポート */
function listenedPorts(r) {
  const protocol = (r.values.ip_protocol ?? 'tcp').toLowerCase();
  if (r.values.all_ports === true) return [{ protocol: ALL_PROTOCOLS }];
  const written = [r.values.port_range, ...(r.values.ports ?? [])].filter((p) => typeof p === 'string' && p !== '');
  return written.length ? written.map((p) => ({ protocol, ...portRange(p) })) : [{ protocol: ALL_PROTOCOLS }];
}

/** 外部からの通信を受ける転送ルールか。true / false / null（読めない） */
export function listensExternally(r) {
  const scheme = valueAt(r, 'load_balancing_scheme');
  if (scheme === UNKNOWN) return null;
  // Private Service Connect の転送ルールは、空の scheme になる
  if (scheme === '') return false;
  return scheme == null || scheme.startsWith('EXTERNAL');
}

/** 外部の転送ルールは、自分の受けるポートをインターネットに開いている。ファイアウォールと同じ形で表す */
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
