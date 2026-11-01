// 評価のルール。正本の事実を読んで「危ない」ものを指摘する。
// ルールは { id, severity, check(f) } の形で、check は { target, message, evidence } の配列を返す。
// 図の形（枠や線）には触れないので、プロジェクトごとのルールに差し替えられる。
// IaC もクラウドも知らない。種類名や SG・ロールなどの固有の概念は読まず、抽出器が解決した事実だけを読む。
import { broadGrants, wideActionGrants } from '../facts/broadAccess.mjs';

function portText({ protocol, from, to }) {
  if (protocol === '-1' || protocol === 'all') return '全ポート';
  return from === to ? `${protocol}/${from}` : `${protocol}/${from}-${to}`;
}

const ACCESS_TEXT = Object.freeze({ policy: '公開ポリシー', acl: '公開 ACL', endpoint: '公開エンドポイント' });

function accessText({ detail }) {
  return ACCESS_TEXT[detail.via] ?? detail.ports.map(portText).join(', ');
}

/** インターネットから届く、入口以外のリソース。読めず決まらないものは未評価として返す */
export const internetReachable = Object.freeze({
  id: 'internet-reachable',
  severity: 'warning',
  check: (f) => {
    const isEntry = (id) => f.resource(id)?.role === 'entry';
    const groups = Map.groupBy(f.relations('internet-access').filter((r) => !isEntry(r.to)), (r) => r.to);
    const reachable = [...groups.entries()].map(([target, accesses]) => ({
      target,
      message: `インターネットから到達（${[...new Set(accesses.map(accessText))].join(', ')}）`,
      evidence: accesses.flatMap((r) => r.evidence),
    }));
    const unknown = f
      .resources()
      .filter((r) => r.exposure === 'unknown' && !isEntry(r.id))
      .map((r) => ({ target: r.id, severity: 'unevaluated', message: '到達性 未評価', evidence: [{ text: '対象', address: r.id }] }));
    return [...reachable, ...unknown];
  },
});

/** 操作か対象が無制限の権限。権限を使う主体ごとに 1 件。使う側が分からなければ権限の持ち主に付ける */
export const broadPermission = Object.freeze({
  id: 'broad-permission',
  severity: 'warning',
  check: (f) => {
    const users = Map.groupBy(f.relations('runs-as'), (r) => r.to);
    const entries = [...broadGrants(f), ...wideActionGrants(f)].flatMap((grant) => (users.get(grant.role) ?? [{ from: grant.role }]).map(({ from }) => ({ target: from, grant })));
    return [...Map.groupBy(entries, (e) => e.target).entries()].map(([target, group]) => ({
      target,
      message: `無制限の権限（${[...new Set(group.map(({ grant }) => grant.label))].join(', ')}）`,
      evidence: group.flatMap(({ grant }) => grant.evidence),
    }));
  },
});

export const DEFAULT_RULES = Object.freeze([internetReachable, broadPermission]);
