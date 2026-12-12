import { NODE_BOX, GROUP_MIN_WIDTH, GROUP_PADDING } from './cyStyle.js';

const STAGES = Object.freeze(['entry', 'trigger', 'compute', 'storage', 'support']);

const CELL_W = NODE_BOX.captionWidth + 16;
const CELL_H = NODE_BOX.icon + 88;
const MAX_COLS = 4;
const UNIT_GAP = 24;
const ROW_GAP = 40;
const ORDER_PASSES = 4;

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

function structure(elements) {
  const nodes = elements.filter((e) => e.group === 'nodes').map((e) => e.data);
  const byId = new Map(nodes.map((d) => [d.id, d]));
  const childrenOf = Map.groupBy(nodes.filter((d) => d.parent && byId.has(d.parent)), (d) => d.parent);
  const kids = (id) => (childrenOf.get(id) ?? []).map((d) => d.id);
  const isContainer = (id) => childrenOf.has(id);
  const leaves = nodes.filter((d) => !isContainer(d.id) && d.id !== 'internet');
  const isPlumbing = (d) => d.plumbing === true;
  const stageIndex = (d) => STAGES.indexOf(d.stage);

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

function gridShape(s, id) {
  const members = s.kids(id);
  if (!s.isContainer(id) || members.some(s.isContainer) || new Set(members.map((m) => s.byId.get(m).type)).size !== 1) return null;
  const cols = Math.min(MAX_COLS, Math.ceil(Math.sqrt(members.length)));
  return { members, cols, rows: Math.ceil(members.length / cols) };
}

function chainsAmong(ids, linked) {
  const chainOf = new Map(ids.map((id) => [id, id]));
  const root = (id) => (chainOf.get(id) === id ? id : root(chainOf.get(id)));
  ids.forEach((a, i) => ids.slice(i + 1).filter((b) => linked(a, b)).forEach((b) => chainOf.set(root(b), root(a))));
  return (id) => root(id);
}

function packer(s, orderOf, { linked, depthOf }) {
  const memo = new Map();
  const order = (ids) => {
    const chainOf = chainsAmong(ids, linked);
    const keyed = ids.map((id, i) => ({ id, i, len: s.span(id)[1] - s.span(id)[0], key: orderOf(id), depth: depthOf(id) }));
    const chainKey = new Map([...Map.groupBy(keyed, (x) => chainOf(x.id))].map(([chain, members]) => [chain, members.reduce((sum, x) => sum + x.key[0], 0) / members.length]));
    return keyed
      .map((x) => ({ ...x, chain: chainKey.get(chainOf(x.id)) }))
      .sort((a, b) => a.len - b.len || a.chain - b.chain || a.depth - b.depth || a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.i - b.i)
      .map((x) => x.id);
  };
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
      const content = grid ? grid.cols * CELL_W : pack(s.kids(id)).w;
      memo.set(id, !s.isContainer(id) ? CELL_W : Math.max(GROUP_MIN_WIDTH, content + GROUP_PADDING * 2));
    }
    return memo.get(id);
  };
  return { pack, width };
}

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

  const neighbors = neighborsOf(elements, leavesUnder);
  const sameRow = (a, b) => s.span(a)[0] <= s.span(b)[1] && s.span(b)[0] <= s.span(a)[1];
  const flowsBetween = (a, b) => depthOf(a) !== depthOf(b) && neighbors(a).some((n) => leavesUnder(b).includes(n));
  const linkedMemo = new Map();
  const linked = (a, b) => {
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (!linkedMemo.has(key)) linkedMemo.set(key, sameRow(a, b) && (flowsBetween(a, b) || flowsBetween(b, a)));
    return linkedMemo.get(key);
  };
  const chains = { linked, depthOf };
  const placeAll = (orderOf) => {
    const { pack } = packer(s, orderOf, chains);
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
