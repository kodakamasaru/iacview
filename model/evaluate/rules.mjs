// 評価のルール。正本の事実を読んで「AWS 的に危ない」ものを指摘する。
// ルールは { id, severity, check(f) } の形で、check は { target, message, evidence } の配列を返す。
// 図の形（枠や線）には触れないので、プロジェクトごとのルールに差し替えられる。
import { broadGrants } from '../facts/broadAccess.mjs';
import { publicSubnets } from '../facts/subnets.mjs';

const EVERYWHERE = new Set(['cidr:0.0.0.0/0', 'cidr:::/0']);
// インターネットから受けるのが役割のリソース
const PUBLIC_ENTRY_TYPES = new Set(['aws_lb']);
const DATABASE_TYPES = new Set([
  'aws_db_instance',
  'aws_rds_cluster',
  'aws_elasticache_cluster',
  'aws_elasticache_replication_group',
  'aws_redshift_cluster',
  'aws_opensearch_domain',
]);

/**
 * 全リソース許可を、ロールを使う側に向けた指摘にする。使う側が分からなければロールに付ける。
 * 同じ相手の同じサービスへの許可（複数のポリシー、複数のロール経由）は1件にまとめる
 */
function grantFindings(f, grants, messageOf) {
  const assumes = f.relations('assume');
  const entries = grants.flatMap((grant) => {
    const users = assumes.filter((a) => a.to === grant.role).map((a) => a.from);
    return (users.length ? users : [grant.role]).map((target) => ({ target, grant }));
  });
  const groups = Map.groupBy(entries, ({ target, grant }) => `${target}|${grant.service}`);
  return [...groups.values()].map((group) => {
    const labels = [...new Set(group.map(({ grant }) => grant.label))].join(', ');
    return { target: group[0].target, message: messageOf({ ...group[0].grant, label: labels }), evidence: group.flatMap(({ grant }) => grant.evidence) };
  });
}

const isAdmin = (grant) => grant.service === '*' && grant.access !== 'read';

export const adminAccess = Object.freeze({
  id: 'admin-access',
  severity: 'error',
  check: (f) => grantFindings(f, broadGrants(f).filter(isAdmin), (g) => `AWS 全体を操作できる権限があります（${g.label}）`),
});

export const broadAccess = Object.freeze({
  id: 'broad-access',
  severity: 'warning',
  check: (f) =>
    grantFindings(f, broadGrants(f).filter((g) => !isAdmin(g)), (g) => `${g.service === '*' ? 'AWS 全体' : g.service} の全リソースに許可があります（${g.label}）`),
});

export const publicDatabase = Object.freeze({
  id: 'public-database',
  severity: 'error',
  check: (f) => {
    const isPublic = publicSubnets(f);
    return [...DATABASE_TYPES].flatMap((type) => f.resourcesOfType(type)).flatMap((r) => {
      const inPublicSubnet = f.out('in-subnet', r.id).some((s) => isPublic.has(s.to));
      if (!inPublicSubnet && r.attrs?.publicly_accessible !== true) return [];
      const reason = inPublicSubnet ? 'public サブネットに置かれています' : '外部公開の設定になっています';
      return [{ target: r.id, message: `データベースが${reason}`, evidence: [{ text: 'データベース', address: r.id }] }];
    });
  },
});

function portText({ protocol, from, to }) {
  if (protocol === '-1' || protocol === 'all') return '全ポート';
  return from === to ? `${protocol}/${from}` : `${protocol}/${from}-${to}`;
}

const isSinglePort = ({ protocol, from, to }) => protocol !== '-1' && protocol !== 'all' && from === to;

export const openIngress = Object.freeze({
  id: 'open-ingress',
  severity: 'warning',
  check: (f) => {
    const usersOfSg = Map.groupBy(f.relations('has-sg'), (r) => r.to);
    return f
      .relations('sg-ingress')
      .filter((r) => EVERYWHERE.has(r.from))
      .flatMap((r) =>
        (usersOfSg.get(r.to) ?? [])
          // 公開が役割のリソースが、待ち受ける 1 ポートだけを開くのは正常。それ以外はポートに関係なく指摘する
          .filter((user) => !(PUBLIC_ENTRY_TYPES.has(f.typeOf(user.from)) && isSinglePort(r.detail.ports)))
          .map((user) => ({ target: user.from, message: `${portText(r.detail.ports)} がインターネット全体に開いています`, evidence: r.evidence })),
      );
  },
});

export const DEFAULT_RULES = Object.freeze([adminAccess, broadAccess, publicDatabase, openIngress]);
