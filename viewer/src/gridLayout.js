// 構成図の配置の規則（DOM に依存しない純粋関数）。レイアウトの計算に頼らず、規則どおりに座標を決める。
//   行 = 分類 : 入口 → 起動・連携 → 処理 → 保存 → 支援（種類の表で決め、表に無い種類はカテゴリで決める）。
//               VPC の中でも外でも、同じ分類は同じ高さ。図全体で行の高さをそろえる
//   枠 = ブロック : Region / VPC / サブネット / サービスの枠は、中身のある行だけを占める。
//               兄弟の枠どうしで、同じ行を使うものは横に並べ、使う行が重ならないものは同じ x に縦に積む
//   行の中   : つながっている相手の位置（重心）に寄せて並べる（最初は依存の上流から左）。サービスの枠の中は正方形に近い格子
//   配管     : NAT / IGW / VPC エンドポイントは自分の行を持たず、配管以外の中身を持つ一番近い枠の、一番上の行に置く
// 枠の大きさは Cytoscape が中身から決めるので、座標を付けるのは中身を持たないノードだけ。
// どの枠の入れ子（Region・VPC・サブネットがいくつあっても）にも同じ規則を再帰的に当てはめる。
import { NODE_BOX, GROUP_PADDING } from './cyStyle.js';

export const STAGES = Object.freeze(['entry', 'trigger', 'compute', 'storage', 'support']);

const STAGE_OF_TYPE = Object.freeze({
  internet: 'entry',
  aws_cloudfront_distribution: 'entry',
  aws_lb: 'entry',
  aws_apigatewayv2_api: 'entry',
  aws_api_gateway_rest_api: 'entry',
  aws_wafv2_web_acl: 'entry',
  aws_cognito_user_pool: 'entry',
  aws_internet_gateway: 'entry',
  aws_nat_gateway: 'entry',
  aws_vpc_endpoint: 'entry',
  aws_scheduler_schedule: 'trigger',
  aws_cloudwatch_event_rule: 'trigger',
  aws_cloudwatch_event_bus: 'trigger',
  aws_pipes_pipe: 'trigger',
  aws_sqs_queue: 'trigger',
  aws_sns_topic: 'trigger',
  aws_sfn_state_machine: 'trigger',
  aws_kinesis_stream: 'trigger',
  aws_kinesis_firehose_delivery_stream: 'trigger',
  aws_batch_job_queue: 'trigger',
  aws_lambda_function: 'compute',
  aws_ecs_service: 'compute',
  aws_ecs_task_definition: 'compute',
  aws_batch_compute_environment: 'compute',
  aws_instance: 'compute',
  aws_db_instance: 'storage',
  aws_rds_cluster: 'storage',
  aws_db_proxy: 'storage',
  aws_dynamodb_table: 'storage',
  aws_elasticache_replication_group: 'storage',
  aws_elasticache_cluster: 'storage',
  aws_s3_bucket: 'storage',
  aws_efs_file_system: 'storage',
  aws_ecr_repository: 'support',
  aws_codebuild_project: 'support',
  aws_codepipeline: 'support',
  aws_secretsmanager_secret: 'support',
  aws_kms_key: 'support',
});

const STAGE_OF_CATEGORY = Object.freeze({ network: 'entry', messaging: 'trigger', compute: 'compute', database: 'storage', storage: 'storage', security: 'support' });

/** 段。種類の表 → 種類の頭（aws_lb.application → aws_lb）→ カテゴリ → 支援 の順に決める */
export function stageOf(type, category) {
  return STAGE_OF_TYPE[type] ?? STAGE_OF_TYPE[type?.split('.')[0]] ?? STAGE_OF_CATEGORY[category] ?? 'support';
}

// 1つのノードが占める大きさ（アイコン + 3行のキャプション）
const CELL_W = NODE_BOX.captionWidth + 16;
const CELL_H = NODE_BOX.icon + 88;
const MAX_COLS = 4;
// 横に並ぶ兄弟の間と、行と行の間（枠の余白に加えて空ける）
const UNIT_GAP = 24;
const ROW_GAP = 40;
// 重心で並べ直すとき、行を上から下（または下から上）へ掃く回数（数回で落ち着く）
const ORDER_PASSES = 4;

// 自分の行を持たない配管（入っている枠の一番上の行に置く）
const PLUMBING_TYPES = new Set(['aws_internet_gateway', 'aws_egress_only_internet_gateway', 'aws_nat_gateway', 'aws_vpc_endpoint', 'aws_vpn_gateway', 'aws_ec2_transit_gateway_vpc_attachment']);

/**
 * 依存の起点からの距離（幅優先）。起点 = 入ってくる線が無いもの。循環だけでできた塊は最後
 * 線は「依存」のレイヤーだけを使う（レイヤーの無い図ではすべての線）
 */
function flowDepths(elements) {
  const edges = elements.filter((e) => e.group === 'edges');
  const layered = edges.some((e) => /\blayer-/.test(e.classes ?? ''));
  const flows = (layered ? edges.filter((e) => /\blayer-data\b/.test(e.classes ?? '')) : edges).map((e) => e.data);
  const targets = new Set(flows.map((f) => f.target));
  const next = flows.reduce((acc, f) => acc.set(f.source, [...(acc.get(f.source) ?? []), f.target]), new Map());
  const depth = new Map([...new Set(flows.map((f) => f.source))].filter((id) => !targets.has(id)).map((id) => [id, 0]));
  for (let frontier = [...depth.keys()]; frontier.length; ) {
    frontier = frontier.flatMap((id) => (next.get(id) ?? []).filter((t) => !depth.has(t)).map((t) => (depth.set(t, depth.get(id) + 1), t)));
  }
  return depth;
}

/** 木の形: 子の一覧、葉、葉の行（使っている分類だけを詰めた番号）、枠が占める行の範囲 */
function structure(elements) {
  const nodes = elements.filter((e) => e.group === 'nodes').map((e) => e.data);
  const byId = new Map(nodes.map((d) => [d.id, d]));
  const childrenOf = Map.groupBy(nodes.filter((d) => d.parent && byId.has(d.parent)), (d) => d.parent);
  const kids = (id) => (childrenOf.get(id) ?? []).map((d) => d.id);
  const isContainer = (id) => childrenOf.has(id);
  const leaves = nodes.filter((d) => !isContainer(d.id) && d.id !== 'internet');
  const isPlumbing = (d) => PLUMBING_TYPES.has(d.type?.split('.')[0]);
  const stageIndex = (d) => STAGES.indexOf(stageOf(d.type, d.category));

  // 配管以外の葉が占める分類の範囲（枠ごと）。配管は、入っている枠の一番上の分類に置く（配管だけなら入口）
  const ownStages = new Map();
  const stagesUnder = (id) => {
    if (!ownStages.has(id)) {
      const d = byId.get(id);
      ownStages.set(id, isContainer(id) ? kids(id).flatMap(stagesUnder) : isPlumbing(d) ? [] : [stageIndex(d)]);
    }
    return ownStages.get(id);
  };
  const stageOfLeaf = (d) => {
    if (!isPlumbing(d)) return stageIndex(d);
    // 配管以外の中身を持つ枠まで親をさかのぼる（エンドポイントのサービスの枠 → サブネット）
    for (let cur = d.parent; cur && byId.has(cur); cur = byId.get(cur).parent) {
      if (stagesUnder(cur).length) return Math.min(...stagesUnder(cur));
    }
    return STAGES.indexOf('entry');
  };
  const leafStage = new Map(leaves.map((d) => [d.id, stageOfLeaf(d)]));
  const used = [...new Set(leafStage.values())].sort((a, b) => a - b);
  const rowOf = new Map([...leafStage].map(([id, st]) => [id, used.indexOf(st)]));

  const spans = new Map();
  const span = (id) => {
    if (!spans.has(id)) {
      const rows = isContainer(id) ? kids(id).map(span).flat() : [rowOf.get(id)];
      spans.set(id, [Math.min(...rows), Math.max(...rows)]);
    }
    return spans.get(id);
  };
  return { nodes, byId, kids, isContainer, leaves, rowOf, rowCount: used.length, span };
}

/**
 * 枠や葉 id とつながっている相手（id の中身の外にある線の端）。線の端が枠なら、その枠の id のまま返す
 * @returns {(id: string) => string[]}
 */
function neighborsOf(elements, leavesUnder) {
  const edges = elements.filter((e) => e.group === 'edges').map((e) => e.data);
  const memo = new Map();
  return (id) => {
    if (!memo.has(id)) {
      const inside = new Set([id, ...leavesUnder(id)]);
      memo.set(id, edges.flatMap((e) => (inside.has(e.source) && !inside.has(e.target) ? [e.target] : inside.has(e.target) && !inside.has(e.source) ? [e.source] : [])));
    }
    return memo.get(id);
  };
}

/** 中身がすべて同じ種類の葉の枠（サービスの枠）は格子にする。列数は正方形に近く */
function gridShape(s, id) {
  const members = s.kids(id);
  if (!s.isContainer(id) || members.some(s.isContainer) || new Set(members.map((m) => s.byId.get(m).type)).size !== 1) return null;
  const cols = Math.min(MAX_COLS, Math.ceil(Math.sqrt(members.length)));
  return { members, cols, rows: Math.ceil(members.length / cols) };
}

/**
 * 横の並べ方: 兄弟を順に、占める行のどれとも重ならない一番左に置く。幅と、兄弟ごとの x を返す
 * 並べる順: 1 行だけの枠が先（VPC のような何行もまたぐ枠は右へ）、そのあとは orderOf の小さい順
 */
function packer(s, orderOf) {
  const memo = new Map();
  const order = (ids) =>
    ids
      .map((id, i) => ({ id, i, len: s.span(id)[1] - s.span(id)[0], key: orderOf(id) }))
      .sort((a, b) => a.len - b.len || a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.i - b.i)
      .map((x) => x.id);
  const pack = (ids) => {
    const right = new Map();
    const offsets = new Map();
    order(ids).forEach((id) => {
      const [a, b] = s.span(id);
      const rows = Array.from({ length: b - a + 1 }, (_, k) => a + k);
      const x = Math.max(0, ...rows.map((r) => right.get(r) ?? 0));
      offsets.set(id, x);
      rows.forEach((r) => right.set(r, x + width(id) + UNIT_GAP));
    });
    return { offsets, w: Math.max(0, ...[...right.values()].map((x) => x - UNIT_GAP)) };
  };
  const width = (id) => {
    if (!memo.has(id)) {
      const grid = gridShape(s, id);
      memo.set(id, !s.isContainer(id) ? CELL_W : grid ? grid.cols * CELL_W + GROUP_PADDING * 2 : pack(s.kids(id)).w + GROUP_PADDING * 2);
    }
    return memo.get(id);
  };
  return { pack, width };
}

/** 行の y。行の高さは図全体で中身が一番高いマス、行の間は閉じる枠と開く枠の余白ぶん */
function rowTops(s) {
  const parentChain = (id) => {
    const chain = [];
    for (let cur = s.byId.get(id)?.parent; cur && s.byId.has(cur); cur = s.byId.get(cur).parent) chain.push(cur);
    return chain;
  };
  const height = Array.from({ length: s.rowCount }, () => CELL_H);
  const closing = Array.from({ length: s.rowCount }, () => 0);
  const opening = Array.from({ length: s.rowCount }, () => 0);
  s.leaves.forEach((d) => {
    const r = s.rowOf.get(d.id);
    const grid = d.parent && gridShape(s, d.parent);
    if (grid) height[r] = Math.max(height[r], grid.rows * CELL_H);
    const chain = parentChain(d.id);
    closing[r] = Math.max(closing[r], chain.filter((c) => s.span(c)[1] === r).length);
    opening[r] = Math.max(opening[r], chain.filter((c) => s.span(c)[0] === r).length);
  });
  const tops = height.reduce((acc, h, r) => [...acc, r === 0 ? 0 : acc[r - 1] + height[r - 1] + (closing[r - 1] + opening[r]) * GROUP_PADDING + ROW_GAP], []);
  return { tops, topOpening: opening[0] };
}

/**
 * @param {object[]} elements projectView の出力（nodes の data に type / category / parent）
 * @returns {Record<string, { x: number, y: number }>} 中身を持たないノードの座標
 */
export function gridLayout(elements) {
  const s = structure(elements);
  const depths = flowDepths(elements);
  const leavesMemo = new Map();
  const leavesUnder = (id) => {
    if (!leavesMemo.has(id)) leavesMemo.set(id, s.isContainer(id) ? s.kids(id).flatMap(leavesUnder) : [id]);
    return leavesMemo.get(id);
  };
  const depthOf = (id) => Math.min(...leavesUnder(id).map((l) => depths.get(l) ?? Number.MAX_SAFE_INTEGER));
  const { tops, topOpening } = rowTops(s);
  const iconY = (r, k = 0) => tops[r] + k * CELL_H + NODE_BOX.icon / 2;
  const roots = s.nodes.filter((d) => (!d.parent || !s.byId.has(d.parent)) && d.id !== 'internet').map((d) => d.id);

  /** 並べる順 orderOf（[第1キー, 第2キー]）で、葉の座標を決める */
  const placeAll = (orderOf) => {
    const { pack } = packer(s, orderOf);
    const positions = {};
    const place = (id, x0) => {
      if (!s.isContainer(id)) {
        positions[id] = { x: x0 + CELL_W / 2, y: iconY(s.rowOf.get(id)) };
        return;
      }
      const grid = gridShape(s, id);
      if (grid) {
        const ordered = grid.members.map((m, i) => ({ m, i, key: orderOf(m) })).sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.i - b.i);
        ordered.forEach(({ m }, i) => {
          positions[m] = { x: x0 + GROUP_PADDING + (i % grid.cols) * CELL_W + CELL_W / 2, y: iconY(s.span(id)[0], Math.floor(i / grid.cols)) };
        });
        return;
      }
      const { offsets } = pack(s.kids(id));
      offsets.forEach((dx, child) => place(child, x0 + GROUP_PADDING + dx));
    };
    pack(roots).offsets.forEach((dx, root) => place(root, dx));
    return positions;
  };

  // 1 回目は依存の上流から。そのあと、行を 1 つずつ（上から下、下から上へ）、つながっている相手の x の平均（重心）に寄せて
  // 並べ直す（交差が減る）。並べ直す行以外は今の順のまま（全部を同時に動かすと、互いに入れ替わり続けて落ち着かない）
  const neighbors = neighborsOf(elements, leavesUnder);
  const meanX = (ids, positions) => ids.reduce((sum, id) => sum + positions[id].x, 0) / ids.length;
  const rowsDown = Array.from({ length: s.rowCount }, (_, r) => r);
  const sweeps = Array.from({ length: ORDER_PASSES }, (_, k) => (k % 2 ? rowsDown.toReversed() : rowsDown)).flat();
  const rowSpanOf = (id) => (s.isContainer(id) ? s.span(id) : [s.rowOf.get(id), s.rowOf.get(id)]);
  const reorderRow = (current, row) => {
    const xOf = (id) => (current[id] ? current[id].x : meanX(leavesUnder(id), current));
    return placeAll((id) => {
      const [a, b] = rowSpanOf(id);
      const others = a <= row && row <= b ? neighbors(id).filter((o) => current[o] || leavesUnder(o).every((l) => current[l])) : [];
      return [others.length ? others.reduce((sum, o) => sum + xOf(o), 0) / others.length : xOf(id), xOf(id)];
    });
  };
  const positions = sweeps.reduce(reorderRow, placeAll((id) => [depthOf(id), 0]));

  if (s.byId.has('internet')) positions.internet = { x: CELL_W / 2, y: (tops[0] ?? 0) - topOpening * GROUP_PADDING - ROW_GAP - CELL_H + NODE_BOX.icon / 2 };
  return positions;
}
