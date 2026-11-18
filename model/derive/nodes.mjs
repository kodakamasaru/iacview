// 表示器: モデルのノードを作る。リソース、枠、線の端点だけのもの。
import { portLabel } from '../facts/labels.mjs';
import { ANY_TARGET, CIDR, INTERNET_ID, PRESET, PRINCIPAL, isEverywhere } from '../schema.mjs';
import { principalOf, resourceDisplay } from './display.mjs';
import { accountId, isScopeId, scopeService } from './ids.mjs';

export function resourceNode(r, prefix) {
  const { type, kind, category } = resourceDisplay(r);
  return {
    id: r.id,
    address: r.id,
    type,
    ...(r.role ? { role: r.role } : {}),
    summary: r.summary,
    settings: r.settings,
    kind,
    name: r.displayName.startsWith(prefix) ? r.displayName.slice(prefix.length) : r.displayName,
    fullName: r.displayName,
    category,
    related: r.related,
    uses: r.uses,
  };
}

/**
 * モジュールのロールが3つとも "worker" になる、のように同じ種類で名前が重なったら区別する。
 * 補う情報は、抽出器が渡す手がかり（nameHints）を前から順に見て、重なりが解消するものを使う。
 */
export function disambiguate(nodes, f) {
  const keyOf = (n) => `${n.kind}|${n.name}`;
  const groups = Map.groupBy(nodes, keyOf);
  const hintsOf = (n) => f.resource(n.address).nameHints;
  const renamed = new Map(
    [...groups.values()]
      .filter((g) => g.length > 1 && g.every((n) => n.address))
      .flatMap((g) => {
        const level = [0, 1, 2].find((i) => new Set(g.map((n) => hintsOf(n)[i])).size === g.length) ?? 2;
        return g.map((n) => [n.id, `${n.name} (${hintsOf(n)[level] ?? hintsOf(n).at(-1)})`]);
      }),
  );
  return nodes.map((n) => (renamed.has(n.id) ? { ...n, name: renamed.get(n.id) } : n));
}

export function accountNode(account, known, aliases, { facets: { accountKind, labels } }) {
  const alias = aliases[account];
  const name = !known ? `既定の${labels.account}` : alias && alias !== account ? `${alias} (${account})` : account;
  return { id: accountId(account), type: 'account', kind: accountKind, name, category: 'group', summary: '', settings: [], attrs: {}, related: [], address: null };
}

export function regionNode(id, region) {
  return { id, type: 'region', kind: 'Region', name: region, category: 'group', summary: '', settings: [], attrs: {}, related: [], address: null };
}

/**
 * リソースではないがエッジの端点として出てくるノード（インターネット、サービスプリンシパルなど）
 * @param {string} [holderType] 主体が関わるリソースの種類。主体の呼び方を決める
 */
export function syntheticNode(id, main, holderType) {
  const base = { summary: '', settings: [], attrs: {}, related: [], category: 'external' };
  if (id === INTERNET_ID) return { ...base, id, type: 'internet', kind: 'Internet', name: 'Internet' };
  if (id === ANY_TARGET) return { ...base, id, type: 'wildcard', kind: 'Wildcard', name: '全リソース', category: 'security' };
  if (PRINCIPAL.matches(id)) {
    const { kind, icon } = principalOf(PRINCIPAL.valueOf(id), holderType);
    return { ...base, id, type: 'principal', kind, icon, name: PRINCIPAL.valueOf(id) };
  }
  if (CIDR.matches(id)) return { ...base, id, type: 'cidr', kind: 'CIDR', name: CIDR.valueOf(id) };
  if (isScopeId(id)) {
    const service = scopeService(id);
    const label = main.serviceName?.(service) ?? service;
    return { ...base, id, type: 'all-scope', kind: service === '*' ? 'すべてのサービス' : label, name: service === '*' ? 'すべてのサービス' : `すべての ${label}`, category: 'security' };
  }
  if (PRESET.matches(id)) return { ...base, id, type: 'preset', kind: '定義済みの権限', name: PRESET.valueOf(id), category: 'security' };
  return null;
}

/** ファイアウォールの送信の許可を、リソースの設定欄に足す。読めないルールは隠さない */
export function withEgress(node, f, nameOf) {
  const firewalls = f.resource(node.id) ? f.out('in-firewall', node.id).map((m) => m.to) : [];
  const rules = [node.id, ...firewalls].flatMap((id) => f.out('firewall-egress', id));
  if (rules.length === 0) return node;
  const place = ({ to, detail }) => (isEverywhere(detail.cidr) ? 'すべての宛先' : (detail.cidr ?? f.resource(to)?.displayName ?? nameOf(to)));
  const text = (r) => (r.detail.unread ? '不明' : `${r.detail.access === 'deny' ? '拒否 ' : ''}${place(r)} ${portLabel(r.detail.ports, '全ポート')}`);
  return { ...node, settings: [...node.settings, { label: 'アウトバウンド', value: [...new Set(rules.map(text))].join(' / ') }] };
}

/** NW 視点で線にしなかった「枠の中からの許可」を、リソースの設定欄に足す */
export function withNotes(node, notes, nameOf) {
  const list = notes[node.id];
  if (!list?.length) return node;
  const value = list.map((n) => `${nameOf(n.from)} → ${n.label}`).join(' / ');
  return { ...node, settings: [...node.settings, { label: 'インバウンド', value }] };
}
