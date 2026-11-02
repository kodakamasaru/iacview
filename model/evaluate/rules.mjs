// 評価のルール。正本の事実を読んで「危ない」ものを指摘する。
// ルールは { id, severity, check(f) } の形で、check は { target, message, evidence } の配列を返す。
// 図の形（枠や線）には触れないので、プロジェクトごとのルールに差し替えられる。
// IaC もクラウドも知らない。種類名やファイアウォール・ロールなどの固有の概念は読まず、抽出器が解決した事実だけを読む。
import { actionLabel } from '../common.mjs';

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

/** 別の入口の後ろにあるのに、インターネットから直接も届くもの。届くかが決まらないものは未評価として返す */
export const entryBypass = Object.freeze({
  id: 'entry-bypass',
  severity: 'warning',
  check: (f) => {
    const behind = f.relations('flow').filter((r) => f.resource(r.from)?.role === 'entry' && r.from !== r.to);
    const direct = Map.groupBy(f.relations('internet-access'), (r) => r.to);
    return [...Map.groupBy(behind, (r) => r.to).entries()].flatMap(([target, flows]) => {
      const accesses = direct.get(target);
      if (accesses) {
        const entries = [...new Set(flows.map((r) => f.resource(r.from).displayName))].join(', ');
        return [{ target, message: `入口の迂回（${entries}）`, evidence: [...flows, ...accesses].flatMap((r) => r.evidence) }];
      }
      if (f.resource(target)?.exposure !== 'unknown') return [];
      return [{ target, severity: 'unevaluated', message: '迂回 未評価', evidence: flows.flatMap((r) => r.evidence) }];
    });
  },
});

const grantLabel = (grant) => (grant.detail.actions.length ? actionLabel(grant.detail.actions) : grant.to.slice(grant.to.indexOf(':') + 1));

/** 対象か操作の範囲が level の権限を、権限を使う主体ごとに 1 件にする。使う側が分からなければ権限の持ち主に付ける */
function permissionFindings(f, level, title) {
  const users = Map.groupBy(f.relations('runs-as'), (r) => r.to);
  const grants = f.relations('grant').filter(({ detail: { scope } }) => scope.targets === level || scope.actions === level);
  const entries = grants.flatMap((grant) => (users.get(grant.from) ?? [{ from: grant.from }]).map(({ from }) => ({ target: from, grant })));
  return [...Map.groupBy(entries, (e) => e.target).entries()].map(([target, group]) => ({
    target,
    message: `${title}（${[...new Set(group.map((e) => grantLabel(e.grant)))].join(', ')}）`,
    evidence: group.flatMap((e) => e.grant.evidence),
  }));
}

/** 対象か操作を絞っていない権限 */
export const broadPermission = Object.freeze({ id: 'broad-permission', severity: 'warning', check: (f) => permissionFindings(f, 'all', '無制限の権限') });

/** パターンで指定した権限（bucket/* など）。ほとんどの構成に付くので、既定では動かさない */
export const patternPermission = Object.freeze({ id: 'pattern-permission', severity: 'off', check: (f) => permissionFindings(f, 'pattern', 'パターン指定の権限') });

/** 範囲の読めない権限（中身の分からない定義済みの権限など）。既定では動かさない */
export const unknownPermission = Object.freeze({ id: 'unknown-permission', severity: 'off', check: (f) => permissionFindings(f, 'unknown', '範囲不明の権限') });

/** 受信は許可されているのに、送信の許可が無くて届かない組。実体と設定の食い違い */
export const egressBlocked = Object.freeze({
  id: 'egress-blocked',
  severity: 'warning',
  check: (f) =>
    f.relations('egress-blocked').map((r) => ({
      target: r.from,
      message: `アウトバウンド未許可（${f.resource(r.to)?.displayName ?? r.to}、${portText(r.detail.ports)}）`,
      evidence: r.evidence,
    })),
});

export const DEFAULT_RULES = Object.freeze([internetReachable, entryBypass, egressBlocked, broadPermission, patternPermission, unknownPermission]);
