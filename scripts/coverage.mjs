function* walkModule(module) {
  if (!module) return;
  yield* module.resources ?? [];
  for (const child of module.child_modules ?? []) yield* walkModule(child);
}

export function coverageOf(plan, model) {
  const managed = [...walkModule(plan.planned_values?.root_module)].filter((r) => r.mode === 'managed');
  const nodeIds = new Set(model.nodes.map((n) => n.id));
  const views = Object.values(model.views);
  const explained = new Set([
    ...nodeIds,
    ...model.nodes.flatMap((n) => n.related ?? []),
    ...views.flatMap((v) => v.edges.flatMap((e) => (e.evidence ?? []).map((ev) => ev.address))),
  ]);
  const unexplained = managed
    .filter((r) => !explained.has(r.address))
    .reduce((acc, r) => acc.set(r.type, (acc.get(r.type) ?? 0) + 1), new Map());

  return {
    total: managed.length,
    nodes: managed.filter((r) => nodeIds.has(r.address)).length,
    explained: managed.filter((r) => explained.has(r.address)).length,
    unexplained: [...unexplained.entries()].sort((a, b) => b[1] - a[1]),
    edges: Object.fromEntries(Object.entries(model.views).map(([k, v]) => [k, v.edges.length])),
    inferred: model.views.data.edges.filter((e) => e.inferred).length,
  };
}

export function recallOf(model, expectations = {}) {
  return Object.entries(expectations).map(([view, { edges = [], nodes = [], absent = [] }]) => {
    const v = model.views[view] ?? { edges: [], nodes: [] };
    const has = (a, b) => v.edges.some((e) => e.source === a && e.target === b);
    const edgeChecks = edges.map((spec) => {
      const both = spec.includes('<->');
      const [a, b] = spec.split(both ? '<->' : '->').map((x) => x.trim());
      return { spec, ok: has(a, b) || (both && has(b, a)) };
    });
    const nodeChecks = nodes.map((id) => ({ spec: `node ${id}`, ok: v.nodes.includes(id) }));
    const absentChecks = absent.map((spec) => {
      const [a, b] = spec.split('->').map((x) => x.trim());
      return { spec: `余計: ${spec}`, ok: !has(a, b) };
    });
    const checks = [...edgeChecks, ...nodeChecks, ...absentChecks];
    return { view, hit: checks.filter((c) => c.ok).length, total: checks.length, missing: checks.filter((c) => !c.ok).map((c) => c.spec) };
  });
}
