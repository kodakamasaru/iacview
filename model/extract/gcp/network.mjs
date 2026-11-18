// 抽出（ネットワーク、GCP）: 置き場所と、ファイアウォールの読み解き。
// ファイアウォールはリソースを直接指さず、タグかサービスアカウントで当たる先を決める。
// どちらも書かれていなければ、ネットワークのすべてのインスタンスが対象になる。
import { allRefsOf, blocksOf, exprAt, refsOf, resourcesOfType, sameStack, UNKNOWN, valueAt } from '../plan.mjs';
import { anyUnknown } from '../values.mjs';
import { protocolName } from '../protocol.mjs';
import { relation } from '../relation.mjs';
import { rowOf } from './catalog.mjs';
import { accountEmailsOf, serviceAccountsOf, shapesOf } from './iam.mjs';
import { matchesEmail } from './values.mjs';
import { ALL_PROTOCOLS, ANY_TARGET, CIDR } from '../../schema.mjs';

const NETWORK = 'google_compute_network';
const SUBNET = 'google_compute_subnetwork';
const ROUTER = 'google_compute_router';

/** 書かれた参照のうち、管理対象のリソース。plan の外のネットワークは枠にしない */
const managedRefs = (expressions, index, type) => allRefsOf(expressions, index).filter((a) => index.get(a).type === type && index.get(a).mode === 'managed');

/** リソースが置かれたサブネットとネットワーク。サブネットとルーターは、自分のネットワークを持つ */
export function placementOf(r, index) {
  if (rowOf(r)?.noPlacement) return { subnets: [], networks: [] };
  const shapes = shapesOf(r, index);
  const subnets = [...new Set(shapes.flatMap((s) => managedRefs(s.expressions, index, SUBNET)))];
  const routers = shapes.flatMap((s) => managedRefs(s.expressions, index, ROUTER));
  const owners = [...shapes, ...[...subnets, ...routers].map((a) => index.get(a))];
  return { subnets, networks: [...new Set(owners.flatMap((s) => managedRefs(s.expressions, index, NETWORK)))] };
}

export function placementRelations(nodes, index) {
  const others = [SUBNET, 'google_compute_firewall'].flatMap((t) => resourcesOfType(index, t));
  const located = [...new Map([...nodes, ...others].map((r) => [r.address, r])).values()];
  const placed = located.filter((r) => rowOf(r)?.role !== 'network').map((r) => ({ r, ...placementOf(r, index) }));
  return [
    ...placed.flatMap(({ r, networks }) => networks.map((n) => relation({ type: 'in-network', from: r.address, to: n, evidence: [{ address: r.address }] }))),
    ...placed.filter(({ r }) => r.type !== SUBNET).flatMap(({ r, subnets }) => subnets.map((s) => relation({ type: 'in-subnet', from: r.address, to: s, evidence: [{ address: r.address }] }))),
  ];
}

export const portRange = (text) => {
  const [from, to = from] = String(text).split('-').map(Number);
  return { from, to };
};

/** allow / deny のブロックを、ポートの範囲ごとにする。protocol の読めないブロックはポートにならない（ルールの unread で見る） */
function portsOf(blocks) {
  return blocksOf(blocks).filter(({ protocol }) => typeof protocol === 'string').flatMap(({ protocol, ports }) => {
    const name = protocolName(protocol);
    if (name === ALL_PROTOCOLS) return [{ protocol: ALL_PROTOCOLS }];
    if (ports?.length) return ports.map((p) => ({ protocol: name, ...portRange(p) }));
    return [name === 'tcp' || name === 'udp' ? { protocol: name, from: 0, to: 65535 } : { protocol: name, from: -1, to: -1 }];
  });
}

/** 文字列の並びと、そこに書かれた参照 */
const accountsIn = (r, attr, index) => allRefsOf(r.expressions[attr], index).filter((a) => index.get(a).type === 'google_service_account');

/** サービスアカウントのメールの値を、同じスタックのサービスアカウントに突き合わせる。プロジェクトが違えば別の実体 */
function accountsByEmail(values, index, from) {
  const emails = (values ?? []).filter((v) => typeof v === 'string');
  return resourcesOfType(index, 'google_service_account').filter((s) => sameStack(s, from) && emails.some((email) => matchesEmail(s, email) !== false)).map((s) => s.address);
}

/** 名前か URL で書いたネットワーク */
function networkNamed(value, index) {
  if (typeof value !== 'string') return undefined;
  const name = value.split('/').at(-1);
  const project = value.match(/\/projects\/([^/]+)\//)?.[1];
  return resourcesOfType(index, NETWORK).find((n) => n.values.name === name && (!project || !n.values.project || n.values.project === project))?.address;
}

function ruleOf(r, index) {
  const account = (attr) => [...new Set([...accountsIn(r, attr, index), ...accountsByEmail(r.values[attr], index, r)])];
  const network = managedRefs(r.expressions.network, index, NETWORK)[0] ?? networkNamed(r.values.network, index);
  // 参照で書いたサービスアカウントは、値が未確定でも読める
  const unread = (attr) => anyUnknown(r.unknown?.[attr]) && !accountsIn(r, attr, index).length;
  const targetsUnread = ['target_tags', 'target_service_accounts'].some(unread);
  return {
    address: r.address,
    network,
    networkName: index.get(refsOf(r.expressions.network, index)[0])?.values.name ?? r.values.network,
    priority: r.values.priority ?? 1000,
    targetTags: r.values.target_tags ?? [],
    targetAccounts: account('target_service_accounts'),
    targetEmails: (r.values.target_service_accounts ?? []).filter((v) => typeof v === 'string'),
    hasTargetAccounts: (r.values.target_service_accounts ?? []).length > 0 || r.expressions.target_service_accounts != null,
    sourceRanges: (r.values.source_ranges ?? []).filter((v) => typeof v === 'string'),
    sourceTags: r.values.source_tags ?? [],
    sourceAccounts: account('source_service_accounts'),
    allow: portsOf(r.values.allow),
    deny: portsOf(r.values.deny),
    targetsUnread,
    unread: targetsUnread || ['source_ranges', 'source_tags', 'source_service_accounts', 'allow', 'deny'].some(unread) || (!network && valueAt(r, 'network') === UNKNOWN),
  };
}

/** 受信のルール。向きが送信のものと、無効にしたものは読まない */
export function firewallRules(index) {
  return resourcesOfType(index, 'google_compute_firewall')
    .filter((r) => r.values.direction !== 'EGRESS' && r.values.disabled !== true)
    .map((r) => ruleOf(r, index));
}

/** 送信のルール。宛先を書かなければ、すべての宛先 */
export function egressRules(index) {
  return resourcesOfType(index, 'google_compute_firewall')
    .filter((r) => r.values.direction === 'EGRESS' && r.values.disabled !== true)
    .map((r) => {
      const ranges = (r.values.destination_ranges ?? []).filter((v) => typeof v === 'string');
      const unknownRanges = anyUnknown(r.unknown?.destination_ranges);
      return { ...ruleOf(r, index), destinationRanges: ranges.length || unknownRanges ? ranges : ['0.0.0.0/0'], rangesUnread: unknownRanges };
    });
}

/** インスタンスごとの送信の関係。GCP は既定で送信を通すので、拒否だけが届かない理由になる */
export function egressRelations(rules, members) {
  return rules.flatMap((rule) =>
    members.filter((m) => ruleApplies(rule, m) || mayApply(rule, m)).flatMap((m) => {
      const common = { type: 'firewall-egress', from: m.address, evidence: [{ address: rule.address }] };
      if (!ruleApplies(rule, m)) return [relation({ ...common, to: ANY_TARGET, detail: { rule: rule.address, ports: { protocol: ALL_PROTOCOLS }, unread: true }, key: rule.address })];
      const wide = rule.destinationRanges.includes('0.0.0.0/0');
      const rows = [...rule.allow.map((ports) => ({ ports, access: 'allow' })), ...rule.deny.map((ports) => ({ ports, access: 'deny' }))];
      const read = rows.flatMap(({ ports, access }, n) =>
        rule.destinationRanges.map((cidr) => relation({ ...common, to: CIDR.of(cidr), detail: { rule: rule.address, ports, access, cidr, wide, priority: rule.priority }, key: `${rule.address}#${n}` })),
      );
      return rule.unread || rule.rangesUnread ? [...read, relation({ ...common, to: ANY_TARGET, detail: { rule: rule.address, ports: { protocol: ALL_PROTOCOLS }, unread: true }, key: rule.address })] : read;
    }),
  );
}

const isFirewalled = (r) => 'tags' in (rowOf(r) ?? {});

/** ファイアウォールが見るインスタンス。ネットワーク、タグ、サービスアカウント。tagsUnread はタグの値が未確定 */
function memberOf(r, index) {
  const row = rowOf(r);
  const own = row.tags ? valueAt(r, row.tags) : null;
  const inherited = shapesOf(r, index).filter((s) => s !== r).map((s) => s.values.tags);
  const unknownTags = own === UNKNOWN || anyUnknown(exprAt(r.unknown, row.tags ?? '')) || shapesOf(r, index).some((s) => s !== r && anyUnknown(s.unknown?.tags));
  return {
    address: r.address,
    networks: placementOf(r, index).networks,
    tags: [own, ...inherited].filter(Array.isArray).flat(),
    tagsUnread: unknownTags,
    accounts: serviceAccountsOf(r, index),
    emails: accountEmailsOf(r, index),
  };
}

export const firewallMembers = (nodes, index) => nodes.filter(isFirewalled).map((r) => memberOf(r, index));

const overlaps = (a, b) => a.some((x) => b.includes(x));

/** ルールが当たるか。対象の値が読めないルールは当たると言えない（exposure は unknown にする） */
export function ruleApplies(rule, member) {
  if (rule.targetsUnread || !rule.network || !member.networks.includes(rule.network)) return false;
  if (!rule.targetTags.length && !rule.hasTargetAccounts) return true;
  return overlaps(rule.targetTags, member.tags) || overlaps(rule.targetAccounts, member.accounts) || overlaps(rule.targetEmails, member.emails);
}

/** 対象の値が読めず、当たるかもしれないルールか。当たると言えないが、無いとも言えない */
function mayApply(rule, member) {
  const sameNetwork = !rule.network || member.networks.includes(rule.network);
  return sameNetwork && (rule.targetsUnread || !rule.network || (member.tagsUnread && rule.targetTags.length > 0));
}

/** 送信元のタグの仮のグループ。ネットワークごとに別のもの */
const tagGroup = (rule, tag) => `tag:${rule.networkName}/${tag}`;

export function firewallRelations(rules, members) {
  const inFirewall = (from, to, key) => relation({ type: 'in-firewall', from, to, evidence: [{ address: from }], key });
  const targets = rules.flatMap((rule) => members.filter((m) => ruleApplies(rule, m)).map((m) => inFirewall(m.address, rule.address)));
  const inRule = (rule) => members.filter((m) => m.networks.includes(rule.network));
  const sourceTagGroups = rules.flatMap((rule) => rule.sourceTags.flatMap((tag) => inRule(rule).filter((m) => m.tags.includes(tag)).map((m) => inFirewall(m.address, tagGroup(rule, tag), rule.address))));
  // 送信元のサービスアカウントは、そのアカウントを持つインスタンスの集まりとして表す
  const sourceAccountGroups = rules.flatMap((rule) => rule.sourceAccounts.flatMap((account) => inRule(rule).filter((m) => m.accounts.includes(account)).map((m) => inFirewall(m.address, account, rule.address))));
  const allows = rules.flatMap((rule) =>
    rule.allow.flatMap((ports, n) => {
      const common = { type: 'firewall-allow', to: rule.address, evidence: [{ address: rule.address }], key: `${rule.address}#${n}` };
      const detail = { rule: `${rule.address}#${n}`, ports };
      return [
        ...rule.sourceRanges.map((cidr) => relation({ ...common, from: CIDR.of(cidr), detail: { ...detail, cidr } })),
        ...rule.sourceTags.map((tag) => relation({ ...common, from: tagGroup(rule, tag), detail })),
        ...rule.sourceAccounts.map((account) => relation({ ...common, from: account, detail })),
      ];
    }),
  );
  return [...new Map([...targets, ...sourceTagGroups, ...sourceAccountGroups].map((r) => [`${r.from}|${r.to}`, r])).values(), ...allows];
}

// ファイアウォールのルール以外で受信を許可できるもの。plan の中にあれば、ルールだけでは閉じていると言えない
const POLICY_TYPES = ['google_compute_network_firewall_policy_association', 'google_compute_region_network_firewall_policy_association', 'google_compute_firewall_policy_association', 'google_compute_network_firewall_policy_with_rules'];
export const hasFirewallPolicy = (index) => POLICY_TYPES.some((t) => resourcesOfType(index, t).length > 0);
