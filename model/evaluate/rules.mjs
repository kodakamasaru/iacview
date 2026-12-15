import { actionLabel, portLabel } from '../labels.mjs';
import { endpointValue } from '../schema.mjs';

const portText = (ports) => portLabel(ports, '全ポート');

const ACCESS_TEXT = Object.freeze({ policy: '公開ポリシー', acl: '公開 ACL', endpoint: '公開エンドポイント' });

function accessText({ detail }) {
  return ACCESS_TEXT[detail.via] ?? detail.ports.map(portText).join(', ');
}

const internetReachable = Object.freeze({
  id: 'internet-reachable',
  severity: 'warning',
  check: (f) => {
    const isEntry = (id) => f.resource(id)?.role === 'entry';
    const groups = Map.groupBy(f.relations('internet-access').filter((r) => !isEntry(r.to)), (r) => r.to);
    const reachable = [...groups.entries()].map(([target, accesses]) => ({
      target,
      message: `インターネットから到達（${[...new Set(accesses.map(accessText))].toSorted().join(', ')}）`,
      evidence: accesses.flatMap((r) => r.evidence),
    }));
    const unknown = f
      .resources()
      .filter((r) => r.exposure === 'unknown' && !isEntry(r.id))
      .map((r) => ({ target: r.id, severity: 'unevaluated', message: '到達性 未評価', evidence: [{ text: '対象', address: r.id }] }));
    return [...reachable, ...unknown];
  },
});

const entryBypass = Object.freeze({
  id: 'entry-bypass',
  severity: 'warning',
  check: (f) => {
    const behind = f.relations('flow').filter((r) => f.resource(r.from)?.role === 'entry' && r.from !== r.to);
    const direct = Map.groupBy(f.relations('internet-access'), (r) => r.to);
    return [...Map.groupBy(behind, (r) => r.to).entries()].flatMap(([target, flows]) => {
      const accesses = direct.get(target);
      if (accesses) {
        const entries = [...new Set(flows.map((r) => f.resource(r.from).displayName))].toSorted().join(', ');
        return [{ target, message: `入口の迂回（${entries}）`, evidence: [...flows, ...accesses].flatMap((r) => r.evidence) }];
      }
      if (f.resource(target)?.exposure !== 'unknown') return [];
      return [{ target, severity: 'unevaluated', message: '迂回 未評価', evidence: flows.flatMap((r) => r.evidence) }];
    });
  },
});

const grantLabel = (grant) => (grant.detail.actions.length ? actionLabel(grant.detail.actions) : endpointValue(grant.to));

function permissionFindings(f, level, title) {
  const users = Map.groupBy(f.relations('runs-as'), (r) => r.to);
  const usersOf = (grant) => (users.get(grant.from) ?? [{ from: grant.from }]).map(({ from }) => from);
  const grants = f.relations('grant');
  const entries = grants.filter(({ detail: { scope } }) => scope.targets === level || scope.actions === level).flatMap((grant) => usersOf(grant).map((target) => ({ target, grant })));
  const found = [...Map.groupBy(entries, (e) => e.target).entries()].map(([target, group]) => ({
    target,
    message: `${title}（${[...new Set(group.map((e) => grantLabel(e.grant)))].toSorted().join(', ')}）`,
    evidence: group.flatMap((e) => e.grant.evidence),
  }));
  if (level === 'unknown') return found;
  const reported = new Set(found.map((x) => x.target));
  const unreadGrants = grants.filter((grant) => grant.detail.unread).flatMap((grant) => usersOf(grant).map((target) => ({ target, evidence: grant.evidence })));
  const unknownIdentities = f.resources().filter((r) => r.identity === 'unknown').map((r) => ({ target: r.id, evidence: [{ text: '実行時の権限', address: r.id }] }));
  const unevaluated = [...Map.groupBy([...unreadGrants, ...unknownIdentities].filter((e) => !reported.has(e.target)), (e) => e.target).entries()].map(([target, group]) => ({
    target,
    severity: 'unevaluated',
    message: '権限 未評価',
    evidence: group.flatMap((e) => e.evidence),
  }));
  return [...found, ...unevaluated];
}

const broadPermission = Object.freeze({ id: 'broad-permission', severity: 'warning', check: (f) => permissionFindings(f, 'all', '無制限の権限') });

const patternPermission = Object.freeze({ id: 'pattern-permission', severity: 'off', check: (f) => permissionFindings(f, 'pattern', 'パターン指定の権限') });

const unknownPermission = Object.freeze({ id: 'unknown-permission', severity: 'off', check: (f) => permissionFindings(f, 'unknown', '範囲不明の権限') });

const egressBlocked = Object.freeze({
  id: 'egress-blocked',
  severity: 'warning',
  check: (f) =>
    f.relations('egress-blocked').map((r) => ({
      target: r.from,
      ...(r.detail.unread ? { severity: 'unevaluated' } : {}),
      message: `${r.detail.unread ? 'アウトバウンド 未評価' : 'アウトバウンド未許可'}（${f.resource(r.to)?.displayName ?? r.to}、${portText(r.detail.ports)}）`,
      evidence: r.evidence,
    })),
});

const unguardedEntry = Object.freeze({
  id: 'unguarded-entry',
  severity: 'warning',
  check: (f) =>
    f.relations('unguarded-entry').map((r) => ({
      target: r.to,
      ...(r.detail.unread ? { severity: 'unevaluated' } : {}),
      message: `${r.detail.unread ? '認証の抜け 未評価' : '認証の抜け'}（${r.detail.hosts.join(', ')}）`,
      evidence: r.evidence,
    })),
});

export const DEFAULT_RULES = Object.freeze([internetReachable, entryBypass, unguardedEntry, egressBlocked, broadPermission, patternPermission, unknownPermission]);
