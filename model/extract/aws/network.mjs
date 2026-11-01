// 抽出（NW）: plan から「どこに置かれ、どの SG を持ち、どんなルールと経路があるか」を事実として読む。
// 図のどこに描くか（サブネット層・IGW を入口にするか など）は derive/network.mjs が決める。
import { refsOf, refsOfType, constOf, resourcesOfType, allRefsOf, valueAt } from '../plan.mjs';
import { CATALOG, isGenericNode } from './catalog.mjs';

function placementOf(resource) {
  const row = CATALOG[resource.type]?.placement;
  if (row || !isGenericNode(resource)) return row ?? {};
  // 読み方を個別に持たない種類は、どの属性でサブネットや SG を指していても置き場所にする
  const attrs = Object.keys(resource.expressions ?? {});
  return { subnets: attrs, sgs: attrs };
}

/**
 * 配置の属性（"network_configuration.0.subnets" など）の先頭のキー配下にある参照を、種類で絞って集める。
 * モジュールでは同じ属性が dynamic ブロックで書かれていて決め打ちのパスでは見つからないことがあるので、
 * パスの末尾までは辿らず、先頭のキー配下をまとめて見る。
 */
function refsUnder(expressions, path, index, type) {
  const top = path.split('.')[0];
  return allRefsOf(expressions?.[top], index).filter((a) => index.get(a).type === type);
}

/**
 * リストの添字（var.subnets[0]）は plan の参照では区別できないので、候補が複数になる。
 * apply 後で属性の値が確定していれば、ID が一致するものに絞る
 */
function matchingValue(candidates, resource, path, index) {
  const values = new Set([valueAt(resource, path)].flat());
  const matched = candidates.filter((a) => values.has(index.get(a).values.id));
  return matched.length ? matched : candidates;
}

export function subnetsOf(resource, index) {
  const p = placementOf(resource);
  const direct = (p.subnets ?? []).flatMap((path) => matchingValue(refsUnder(resource.expressions, path, index, 'aws_subnet'), resource, path, index));
  const viaGroup = p.subnetGroup
    ? refsOf(resource.expressions[p.subnetGroup[0]], index)
        .filter((g) => index.get(g).type === p.subnetGroup[1])
        .flatMap((g) => refsOf(index.get(g).expressions.subnet_ids, index))
    : [];
  const viaAttachments = p.attachments
    ? resourcesOfType(index, p.attachments[0])
        .filter((a) => refsOf(a.expressions[p.attachments[1]], index).includes(resource.address))
        .flatMap((a) => refsOf(a.expressions.subnet_id, index))
    : [];
  return [...new Set([...direct, ...viaGroup, ...viaAttachments])].filter((a) => index.get(a).type === 'aws_subnet');
}

export function securityGroupsOf(resource, index) {
  const p = placementOf(resource);
  const direct = (p.sgs ?? []).flatMap((path) => refsUnder(resource.expressions, path, index, 'aws_security_group'));
  const viaAttachments = p.attachments
    ? resourcesOfType(index, p.attachments[0])
        .filter((a) => refsOf(a.expressions[p.attachments[1]], index).includes(resource.address))
        .flatMap((a) => refsOf(a.expressions.security_groups, index))
    : [];
  return [...new Set([...direct, ...viaAttachments])].filter((a) => index.get(a).type === 'aws_security_group');
}

/** IGW へのルートを持つルートテーブルに関連付いたサブネット = パブリックサブネット */
/**
 * サブネットが使うルートテーブル。
 *   1. 関連付けがルートテーブルを指していればそれ
 *   2. 関連付けが VPC（main_route_table_id）を指していれば、その VPC のデフォルトのルートテーブル
 *   3. 関連付けが無ければ、VPC のメインルートテーブル（aws_default_route_table）
 * @returns {Map<string, { table: string, via: string|null }>} サブネット → ルートテーブルと関連付け
 */
export function subnetTables(index) {
  const defaultTableOf = new Map(
    resourcesOfType(index, 'aws_route_table')
      .flatMap((rt) => refsOfType(rt.expressions.default_route_table_id, index, 'aws_vpc').map((vpc) => [vpc, rt.address])),
  );
  const explicit = resourcesOfType(index, 'aws_route_table_association').flatMap((assoc) => {
    const table = refsOfType(assoc.expressions.route_table_id, index, 'aws_route_table')[0]
      ?? defaultTableOf.get(refsOfType(assoc.expressions.route_table_id, index, 'aws_vpc')[0]);
    return table ? refsOfType(assoc.expressions.subnet_id, index, 'aws_subnet').map((subnet) => [subnet, { table, via: assoc.address }]) : [];
  });
  const associated = new Set(explicit.map(([subnet]) => subnet));
  const implicit = resourcesOfType(index, 'aws_subnet')
    .filter((sn) => !associated.has(sn.address))
    .flatMap((sn) => {
      const table = defaultTableOf.get(refsOfType(sn.expressions.vpc_id, index, 'aws_vpc')[0]);
      return table ? [[sn.address, { table, via: null }]] : [];
    });
  return new Map([...explicit, ...implicit]);
}

function portsOf(protocol, from, to) {
  return { protocol, from, to };
}

/**
 * SG ルールが「SG からの許可」かどうか。モジュールでは CIDR のルールでも参照先に SG が出てくることがあるので、
 * plan の値が null と確定していれば SG からの許可ではないとみなす（未確定か、値があるときだけ SG を使う）
 */
function usesSgSource(rule, attr) {
  return rule.unknown?.[attr] === true || typeof rule.values[attr] === 'string';
}

/** SG ルールを { key, target SG, source SG | cidr, ポート } の形にそろえる（key はルールごとに一意） */
export function normalizeSgRules(index) {
  const ingressRules = resourcesOfType(index, 'aws_vpc_security_group_ingress_rule').map((r) => ({
    address: r.address,
    target: refsOfType(r.expressions.security_group_id, index, 'aws_security_group')[0],
    sourceSgs: usesSgSource(r, 'referenced_security_group_id') ? refsOfType(r.expressions.referenced_security_group_id, index, 'aws_security_group') : [],
    // for_each の each.value で書かれていると configuration に定数が無いので、plan の値を読む
    cidrs: [constOf(r.expressions.cidr_ipv4) ?? r.values.cidr_ipv4].filter((c) => typeof c === 'string'),
    key: r.address,
    ports: portsOf(r.values.ip_protocol, r.values.from_port, r.values.to_port),
  }));
  const legacyRules = resourcesOfType(index, 'aws_security_group_rule')
    .filter((r) => r.values.type === 'ingress')
    .map((r) => ({
      address: r.address,
      target: refsOfType(r.expressions.security_group_id, index, 'aws_security_group')[0],
      sourceSgs: usesSgSource(r, 'source_security_group_id') ? refsOfType(r.expressions.source_security_group_id, index, 'aws_security_group') : [],
      cidrs: constOf(r.expressions.cidr_blocks) ?? (Array.isArray(r.values.cidr_blocks) ? r.values.cidr_blocks : []),
      key: r.address,
      ports: portsOf(r.values.protocol, r.values.from_port, r.values.to_port),
    }));
  return [...ingressRules, ...legacyRules, ...inlineRules(index)].filter((r) => r.target);
}

/**
 * aws_security_group の中に書く ingress ブロック。plan の値に1件ずつ入るが、参照する SG の ID は unknown なので、
 * 「SG を参照しているエントリ」には ingress 全体が参照している SG を当てる。
 */
function inlineRules(index) {
  return resourcesOfType(index, 'aws_security_group').flatMap((sg) => {
    const entries = Array.isArray(sg.values.ingress) ? sg.values.ingress : [];
    const referenced = allRefsOf(sg.expressions.ingress, index).filter((a) => index.get(a).type === 'aws_security_group' && a !== sg.address);
    return entries.map((entry, i) => {
      const usesSg = sg.unknown.ingress?.[i]?.security_groups === true || (entry.security_groups ?? []).length > 0;
      return {
        address: sg.address,
        target: sg.address,
        sourceSgs: usesSg ? referenced : [],
        cidrs: (entry.cidr_blocks ?? []).filter((c) => typeof c === 'string'),
        key: `${sg.address}#${i}`,
        ports: portsOf(entry.protocol, entry.from_port, entry.to_port),
      };
    });
  });
}

// network_interface_id は NAT インスタンス（EC2）の ENI。参照は aws_instance の primary_network_interface_id になる
const ROUTE_TARGET_KEYS = ['gateway_id', 'nat_gateway_id', 'transit_gateway_id', 'vpc_endpoint_id', 'egress_only_gateway_id', 'network_interface_id'];
const ROUTE_TARGET_TYPES = new Set(['aws_internet_gateway', 'aws_nat_gateway', 'aws_ec2_transit_gateway', 'aws_vpc_endpoint', 'aws_egress_only_internet_gateway', 'aws_instance', 'aws_network_interface']);

/**
 * ルートテーブルの経路。書き方が3通りあるのでそろえる。
 *   1. route ブロック（configuration で各 route がばらされている場合）
 *   2. route ブロック（「ブロックに見える属性」で、参照がまとめて1つの式になっている場合 → CIDR は planned_values から）
 *   3. 独立した aws_route リソース（terraform-aws-modules/vpc などはこちら）
 */
export function routesOf(rt, index) {
  const expr = rt.expressions.route;
  const isTarget = (a) => ROUTE_TARGET_TYPES.has(index.get(a).type);
  const inline = Array.isArray(expr)
    ? expr.map((route) => ({ cidr: constOf(route.cidr_block), targets: ROUTE_TARGET_KEYS.flatMap((k) => refsOf(route[k], index)), via: rt.address }))
    : (() => {
        const cidrs = (rt.values.route ?? []).map((r) => r.cidr_block).filter(Boolean);
        const targets = refsOf(expr, index).filter(isTarget);
        return targets.length ? [{ cidr: cidrs.join(', ') || null, targets, via: rt.address }] : [];
      })();
  const standalone = resourcesOfType(index, 'aws_route')
    .filter((r) => refsOf(r.expressions.route_table_id, index).includes(rt.address))
    .map((r) => ({
      cidr: r.values.destination_cidr_block ?? r.values.destination_ipv6_cidr_block ?? null,
      targets: ROUTE_TARGET_KEYS.flatMap((k) => refsOf(r.expressions[k], index)).filter(isTarget),
      via: r.address,
    }));
  return [...inline, ...standalone].filter((route) => route.targets.length);
}
