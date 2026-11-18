// 抽出（NW）: plan から「どこに置かれ、どの SG を持ち、どんなルールと経路があるか」を事実として読む。
// 図のどこに描くか（サブネット層・IGW を入口にするか など）は derive/network.mjs が決める。
import { blocksOf, refsOf, refsOfType, constOf, resourcesOfType, allRefsOf, exprAt, unreadText, valueAt } from '../plan.mjs';
import { protocolName } from '../protocol.mjs';
import { ALL_PROTOCOLS } from '../../schema.mjs';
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

/**
 * 書かれた値のうち、plan の中のリソースに解決できないものがあるか。
 * 文字列は ID か名前が一致しなければ plan の外。未確定の値は、解決できた参照の数を超えた分が plan の外
 */
function leavesPlan(index, { value, unknown, refs }) {
  const known = new Set(refs.flatMap((a) => [index.get(a).values.id, index.get(a).values.name]));
  const outside = [value].flat().filter((v) => typeof v === 'string' && v !== '' && !known.has(v));
  return outside.length > 0 || [unknown].flat().filter((u) => u === true).length > refs.length;
}

/** 配置の属性が plan の外を指しているか。書かれていない属性は見ない（plan では未確定になるだけ） */
function placedOutside(resource, paths = [], index, type) {
  return paths.some((path) => {
    if (exprAt(resource.expressions, path) === undefined) return false;
    return leavesPlan(index, { value: exprAt(resource.values, path), unknown: exprAt(resource.unknown, path), refs: refsUnder(resource.expressions, path, index, type) });
  });
}

// 読み方を個別に持たない種類は、どの属性が配置か分からないので見ない
export const hasSubnetOutside = (resource, index) => placedOutside(resource, CATALOG[resource.type]?.placement?.subnets, index, 'aws_subnet');
export const hasSgOutside = (resource, index) => placedOutside(resource, CATALOG[resource.type]?.placement?.sgs, index, 'aws_security_group');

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
  const associations = resourcesOfType(index, 'aws_route_table_association');
  const explicit = associations.flatMap((assoc) => {
    const table = refsOfType(assoc.expressions.route_table_id, index, 'aws_route_table')[0]
      ?? defaultTableOf.get(refsOfType(assoc.expressions.route_table_id, index, 'aws_vpc')[0]);
    return table ? refsOfType(assoc.expressions.subnet_id, index, 'aws_subnet').map((subnet) => [subnet, { table, via: assoc.address }]) : [];
  });
  // 関連付けの先が plan の外でも、メインルートテーブルは使わない
  const associated = new Set(associations.flatMap((assoc) => refsOfType(assoc.expressions.subnet_id, index, 'aws_subnet')));
  const implicit = resourcesOfType(index, 'aws_subnet')
    .filter((sn) => !associated.has(sn.address))
    .flatMap((sn) => {
      const table = defaultTableOf.get(refsOfType(sn.expressions.vpc_id, index, 'aws_vpc')[0]);
      return table ? [[sn.address, { table, via: null }]] : [];
    });
  return new Map([...explicit, ...implicit]);
}

// AWS のすべてのプロトコルの書き方（CloudFormation の YAML では数値の -1 になる）
const ALL_TRAFFIC = '-1';

function portsOf(protocol, from, to) {
  return { protocol: String(protocol) === ALL_TRAFFIC ? ALL_PROTOCOLS : protocolName(protocol), from, to };
}

/**
 * SG ルールが「SG からの許可」かどうか。モジュールでは CIDR のルールでも参照先に SG が出てくることがあるので、
 * plan の値が null と確定していれば SG からの許可ではないとみなす（未確定か、値があるときだけ SG を使う）
 */
function usesSgSource(rule, attr) {
  return rule.unknown?.[attr] === true || typeof rule.values[attr] === 'string';
}

const isUnknown = (flag) => [flag].flat().includes(true);

/** 属性の CIDR の一覧。configuration の定数を優先する */
function cidrsAt(rule, attr) {
  return [constOf(rule.expressions[attr]) ?? rule.values[attr]].flat().filter((c) => typeof c === 'string');
}

/** 許可した送信元を読めないか。CIDR が未確定か、中身を plan から読まないプレフィックスリスト */
function unreadSource(values, unknown, cidrAttrs, prefixAttr) {
  return unknown === true || [...cidrAttrs, prefixAttr].some((attr) => isUnknown(unknown?.[attr])) || [values?.[prefixAttr]].flat().some(Boolean);
}

/** ルールの属性が指す SG。参照が無ければ、ID の値を plan の SG に突き合わせる */
function sgsAt(rule, attr, index) {
  const refs = refsOfType(rule.expressions[attr], index, 'aws_security_group');
  if (refs.length) return refs;
  const value = rule.values[attr];
  return typeof value === 'string' ? resourcesOfType(index, 'aws_security_group').filter((sg) => sg.values.id === value).map((sg) => sg.address) : [];
}

/** 送信のルールの宛先が読めないか。SG を指すのに plan の中の SG に解決できない。受信の送信元は exposure の判定に関わるので変えない */
const unreadDestination = (rule, attr, index, direction) => direction === 'egress' && usesSgSource(rule, attr) && sgsAt(rule, attr, index).length === 0;

/** self の値。未確定なら、自分の SG も宛先かもしれない */
const selfOf = (values, unknown) => ({ self: values?.self === true, selfUnread: isUnknown(unknown?.self) });

/** ルールの付け先の SG */
const targetOf = (r, index) => sgsAt(r, 'security_group_id', index)[0];

/**
 * SG ルールを { key, target SG, source SG | cidr, ポート, unread } の形にそろえる（key はルールごとに一意）。
 * unread は、読めない相手があるルール。cidrs に無くても全開放かもしれない。
 * direction が egress なら、source は送信先を指す。self は自分の SG を相手にするルールで、自分の SG は sourceSgs に入る
 */
export function normalizeSgRules(index, direction = 'ingress') {
  return allSgRules(index, direction).filter((r) => r.target);
}

/** 付け先の読めない送信のルールがあるか。どの SG のものか分からないので、どの SG も閉じているとは言えない */
export const hasUnplacedEgress = (index) => allSgRules(index, 'egress').some((r) => !r.target);

function allSgRules(index, direction) {
  const withSelf = (rule) => ({ ...rule, sourceSgs: rule.self ? [...new Set([...rule.sourceSgs, rule.target])] : rule.sourceSgs });
  const ingressRules = resourcesOfType(index, `aws_vpc_security_group_${direction}_rule`).map((r) => ({
    address: r.address,
    target: targetOf(r, index),
    sourceSgs: usesSgSource(r, 'referenced_security_group_id') ? sgsAt(r, 'referenced_security_group_id', index) : [],
    // for_each の each.value で書かれていると configuration に定数が無いので、plan の値を読む
    cidrs: [...cidrsAt(r, 'cidr_ipv4'), ...cidrsAt(r, 'cidr_ipv6')],
    key: r.address,
    ports: portsOf(r.values.ip_protocol, r.values.from_port, r.values.to_port),
    unread: unreadSource(r.values, r.unknown, ['cidr_ipv4', 'cidr_ipv6'], 'prefix_list_id') || unreadDestination(r, 'referenced_security_group_id', index, direction),
  }));
  const legacyRules = resourcesOfType(index, 'aws_security_group_rule')
    .filter((r) => (r.values.type === 'egress') === (direction === 'egress'))
    .map((r) => ({
      address: r.address,
      target: targetOf(r, index),
      sourceSgs: usesSgSource(r, 'source_security_group_id') ? sgsAt(r, 'source_security_group_id', index) : [],
      ...selfOf(r.values, r.unknown),
      cidrs: [...cidrsAt(r, 'cidr_blocks'), ...cidrsAt(r, 'ipv6_cidr_blocks')],
      key: r.address,
      ports: portsOf(r.values.protocol, r.values.from_port, r.values.to_port),
      unread: unreadSource(r.values, r.unknown, ['cidr_blocks', 'ipv6_cidr_blocks'], 'prefix_list_ids') || unreadDestination(r, 'source_security_group_id', index, direction) || (direction === 'egress' && isUnknown(r.unknown?.self)),
    }));
  return [...ingressRules, ...legacyRules, ...inlineRules(index, direction)].map(withSelf);
}

const SG_RULES = ['aws_vpc_security_group_ingress_rule', 'aws_security_group_rule'];

/** 許可を読み切れない SG。読めないルールを持つか、plan の外にあってルールが無いデータソース。付け先の読めないルールがあれば、どの SG も読み切れない */
export function unreadSgs(index) {
  if (SG_RULES.flatMap((type) => resourcesOfType(index, type)).some((rule) => rule.values.type !== 'egress' && unreadText(rule, 'security_group_id', index))) return new Set(resourcesOfType(index, 'aws_security_group').map((sg) => sg.address));
  const fromRules = normalizeSgRules(index).filter((rule) => rule.unread).map((rule) => rule.target);
  return new Set([...fromRules, ...resourcesOfType(index, 'aws_security_group', 'data').map((sg) => sg.address)]);
}

/**
 * aws_security_group の中に書く ingress / egress ブロック。plan の値に1件ずつ入るが、参照する SG の ID は unknown なので、
 * 「SG を参照しているエントリ」にはブロック全体が参照している SG を当てる。
 * ブロックを書いていないときも plan では未確定になるので、書いたものが丸ごと未確定のときだけ読めないルールにする
 */
function inlineRules(index, direction) {
  return resourcesOfType(index, 'aws_security_group').flatMap((sg) => {
    if (sg.unknown[direction] === true && sg.expressions[direction] !== undefined) return [{ address: sg.address, target: sg.address, sourceSgs: [], cidrs: [], key: `${sg.address}#unread`, ports: portsOf(), unread: true }];
    const entries = Array.isArray(sg.values[direction]) ? sg.values[direction] : [];
    const referenced = allRefsOf(sg.expressions[direction], index).filter((a) => index.get(a).type === 'aws_security_group' && a !== sg.address);
    return entries.map((entry, i) => {
      const usesSg = sg.unknown[direction]?.[i]?.security_groups === true || (entry?.security_groups ?? []).length > 0;
      return {
        address: sg.address,
        target: sg.address,
        sourceSgs: usesSg ? referenced : [],
        ...selfOf(entry, sg.unknown[direction]?.[i]),
        cidrs: [...(entry?.cidr_blocks ?? []), ...(entry?.ipv6_cidr_blocks ?? [])].filter((c) => typeof c === 'string'),
        key: `${sg.address}#${i}`,
        ports: portsOf(entry?.protocol, entry?.from_port, entry?.to_port),
        unread: unreadSource(entry, sg.unknown[direction]?.[i], ['cidr_blocks', 'ipv6_cidr_blocks'], 'prefix_list_ids') || (direction === 'egress' && selfOf(entry, sg.unknown[direction]?.[i]).selfUnread),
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
        const cidrs = blocksOf(rt.values.route).map((r) => r.cidr_block).filter(Boolean);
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

const external = (gateway) => (gateway === 'local' ? undefined : gateway);

/** ルートの gateway_id が plan の外を指しているか。route ブロックと、独立した aws_route のどちらも見る */
function gatewayOutside(rt, index) {
  const expr = rt.expressions.route;
  const rows = [expr].flat().filter((row) => row?.gateway_id !== undefined);
  const inBlocks = rows.some(({ gateway_id: gateway }) => leavesPlan(index, { value: external(constOf(gateway)), unknown: constOf(gateway) === undefined, refs: refsOf(gateway, index) }));
  const inValues = leavesPlan(index, {
    value: blocksOf(rt.values.route).map((r) => external(r.gateway_id)),
    unknown: expr === undefined || Array.isArray(expr) ? false : rt.unknown.route,
    refs: allRefsOf(expr, index),
  });
  const standalone = resourcesOfType(index, 'aws_route')
    .filter((r) => refsOf(r.expressions.route_table_id, index).includes(rt.address) && r.expressions.gateway_id !== undefined)
    .some((r) => leavesPlan(index, { value: r.values.gateway_id, unknown: r.unknown.gateway_id, refs: refsOf(r.expressions.gateway_id, index) }));
  return inBlocks || inValues || standalone;
}

// 別のリソースに付ける経路。ルートテーブルに足す経路と、サブネットに付ける関連付け
const ATTACHED_ROUTES = [['aws_route', 'route_table_id'], ['aws_route_table_association', 'subnet_id']];

/** ゲートウェイの経路が plan の外を指しているルートテーブル。そこが IGW かどうかは読めない。付け先の読めない経路があれば、どのテーブルも読み切れない */
export function unreadRouteTables(index) {
  const tables = resourcesOfType(index, 'aws_route_table');
  const ownerless = ATTACHED_ROUTES.some(([type, attr]) => resourcesOfType(index, type).some((r) => unreadText(r, attr, index)));
  return new Set((ownerless ? tables : tables.filter((rt) => gatewayOutside(rt, index))).map((rt) => rt.address));
}
