import { cidrRelation } from '../../cidr.mjs';
import { actionLabel } from '../../labels.mjs';
import { ANY_TARGET, INTERNET_ID } from '../../schema.mjs';
import { edge, joinedBasis, mergeEdges, pairKey } from '../edges.mjs';
import { directGrants } from './permission/grants.mjs';
import { actionKind } from '../display.mjs';
import { isRegionId } from '../nodes/ids.mjs';

function classifyActions(actions, holderType) {
  const kinds = actions.map((action) => ({ action, kind: actionKind(action, holderType) }));
  const reads = kinds.filter(({ kind }) => ['all', 'consume', 'read'].includes(kind));
  const writes = kinds.filter(({ kind }) => ['all', 'write'].includes(kind));
  return { reads: reads.map(({ action }) => action), writes: writes.map(({ action }) => action) };
}

function knownTargets(f) {
  const byCompute = Map.groupBy(f.relations('references'), (r) => r.from);
  return new Map(
    [...byCompute.entries()].map(([compute, rs]) => [compute, { targets: new Map(rs.map((r) => [r.to, r])), evidence: rs[0].evidence[0].address }]),
  );
}

const knows = (known, compute, target) => known.get(compute)?.targets.has(target) ?? false;

function wildcardToKnown(p, known, f) {
  return [...(known.get(p.compute)?.targets.keys() ?? [])].flatMap((target) => {
    const service = f.resource(target)?.service;
    const actions = p.actions.filter((a) => a === '*' || a.split(':')[0] === service);
    return service && actions.length ? [{ ...p, target, actions, evidence: p.evidence.map((ev) => ({ ...ev, text: `${ev.text}（全リソース）` })) }] : [];
  });
}

function dependency(common, actions, holderType) {
  const unique = [...new Set(actions)];
  const consume = unique.filter((a) => actionKind(a, holderType) === 'consume');
  const request = unique.filter((a) => !consume.includes(a));
  const line = (source, target, as) => (as.length ? [edge({ ...common, source, target, labels: [actionLabel(as)], actions: as })] : []);
  return [...line(common.source, common.target, request), ...line(common.target, common.source, consume)];
}

function permissionDependencies(f, nodeIds, known, explicitPairs) {
  const roleOwners = Map.groupBy(f.relations('runs-as'), (b) => b.to);
  return directGrants(f)
    .flatMap((allow) =>
      (roleOwners.get(allow.from) ?? []).map((b) => ({
        target: allow.to,
        actions: allow.detail.actions,
        evidence: allow.evidence,
        compute: b.from,
        as: b.detail.as,
        facts: [b, allow],
        holderType: f.resource(allow.from)?.type,
      })),
    )
    .flatMap((p) => (p.target === ANY_TARGET ? wildcardToKnown(p, known, f) : [p]))
    .filter((p) => nodeIds.has(p.target) && knows(known, p.compute, p.target))
    .filter((p) => p.compute !== p.target && !explicitPairs.has(pairKey(p.compute, p.target)))
    .flatMap((p) => {
      const { reads, writes } = classifyActions(p.actions, p.holderType);
      const reference = known.get(p.compute).targets.get(p.target);
      const facts = [...p.facts, reference];
      const evidence = [{ text: '参照', address: known.get(p.compute).evidence }, ...p.evidence.map((ev) => ({ ...ev, text: `${p.as}: ${ev.text}` }))];
      const common = { kind: 'flow', ...joinedBasis(facts), via: facts.map((r) => r.id), evidence };
      return dependency({ ...common, source: p.compute, target: p.target }, [...writes, ...reads], p.holderType);
    });
}

function resourcePolicyDependencies(f, nodeIds, known, explicitPairs) {
  const usersOf = Map.groupBy(f.relations('runs-as'), (b) => b.to);
  return f
    .relations('resource-policy')
    .flatMap((policy) => {
      const callers = (usersOf.get(policy.from) ?? []).map((b) => ({ compute: b.from, facts: [b, policy] }));
      return callers.length ? callers : [{ compute: policy.from, facts: [policy] }];
    })
    .map((c) => ({ ...c, target: c.facts.at(-1).to }))
    .filter((c) => nodeIds.has(c.target) && knows(known, c.compute, c.target))
    .filter((c) => c.compute !== c.target && !explicitPairs.has(pairKey(c.compute, c.target)))
    .flatMap(({ compute, target, facts }) => {
      const policy = facts.at(-1);
      const holderType = f.resource(policy.to)?.type;
      const { reads, writes } = classifyActions(policy.detail.actions, holderType);
      const reference = known.get(compute).targets.get(target);
      const all = [...facts, reference];
      const evidence = [{ text: '参照', address: known.get(compute).evidence }, ...policy.evidence];
      const common = { kind: 'flow', ...joinedBasis(all), via: all.map((r) => r.id), evidence };
      return dependency({ ...common, source: compute, target }, [...writes, ...reads], holderType);
    });
}

function networkDependencies(f, networkEdges, known, explicitPairs, frameEdges = []) {
  const cidrsOf = Map.groupBy(frameEdges.filter((e) => e.cidr), (e) => `${e.target}|${e.labels.join()}`);
  const networksOf = (id) =>
    new Set([...f.out('in-subnet', id).flatMap((s) => f.out('in-network', s.to)), ...f.out('in-network', id), ...f.out('in-firewall', id).flatMap((m) => f.out('in-network', m.to))].map((r) => r.to));
  const sameNetwork = (compute, target) => {
    const [mine, theirs] = [networksOf(compute), networksOf(target)];
    return mine.size > 0 && [...mine].every((n) => theirs.has(n));
  };
  const coveredBy = (frameEdge, compute) => {
    const subnets = f.out('in-subnet', compute).map((s) => f.resource(s.to)?.values?.cidr);
    const allowed = cidrsOf.get(`${frameEdge.target}|${frameEdge.labels.join()}`) ?? [];
    return subnets.length > 0 && subnets.every((c) => c && allowed.some((e) => cidrRelation(e.cidr, [c]) === 'covers'));
  };
  const fromFrames = frameEdges.flatMap((frameEdge) =>
    [...known.keys()]
      .filter((compute) => compute !== frameEdge.target && frameEdge.cidr && sameNetwork(compute, frameEdge.target) && f.out('in-subnet', compute).some((s) => cidrRelation(frameEdge.cidr, [f.resource(s.to)?.values?.cidr]) === 'covers') && coveredBy(frameEdge, compute))
      .map((compute) => ({ ...frameEdge, source: compute, label: frameEdge.labels.join(', ') })),
  );
  return [...networkEdges, ...fromFrames]
    .filter((e) => e.kind === 'firewall' && knows(known, e.source, e.target) && !explicitPairs.has(pairKey(e.source, e.target)))
    .map((e) =>
      edge({
        kind: 'flow',
        ...joinedBasis([known.get(e.source).targets.get(e.target), e]),
        via: [known.get(e.source).targets.get(e.target).id, ...e.via],
        source: e.source,
        target: e.target,
        labels: [e.label],
        evidence: [{ text: '参照', address: known.get(e.source).evidence }, ...e.evidence],
      }),
    );
}

export function buildDataView(f, nodeIds, networkEdges, frameEdges) {
  const explicit = f
    .relations('flow')
    .filter((r) => r.from !== r.to)
    .map((r) => edge({ source: r.from, target: r.to, kind: 'flow', labels: [r.detail.label], basis: r.basis, rule: r.rule, via: [r.id], evidence: r.evidence }));
  const explicitPairs = new Set(explicit.map((e) => pairKey(e.source, e.target)));
  const known = knownTargets(f);
  const edges = mergeEdges([...explicit, ...permissionDependencies(f, nodeIds, known, explicitPairs),
    ...resourcePolicyDependencies(f, nodeIds, known, explicitPairs),
    ...networkDependencies(f, networkEdges, known, explicitPairs, frameEdges),
  ]);
  return {
    nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))].filter((id) => id === INTERNET_ID || nodeIds.has(id)),
    parents: {},
    edges: edges.filter((e) => (e.source === INTERNET_ID || nodeIds.has(e.source)) && nodeIds.has(e.target)),
  };
}

export function framedDataView(f, view, network, regionIdOf, primaryRegionId, nodeIds) {
  const networkOf = (id) => {
    for (let cur = network.parents[id]; cur; cur = network.parents[cur]) if (f.roleOf(cur) === 'network') return cur;
    return null;
  };
  const entries = view.nodes.filter((id) => nodeIds.has(id)).map((id) => [id, networkOf(id) ?? regionIdOf(id)]);
  const vpcs = [...new Set(entries.map(([, p]) => p).filter((p) => !isRegionId(p)))];
  const regions = entries.map(([, p]) => p).filter(isRegionId);
  return {
    ...view,
    nodes: [...new Set([primaryRegionId, ...regions, ...vpcs.map(regionIdOf), ...vpcs, ...view.nodes])],
    parents: Object.fromEntries([...entries, ...vpcs.map((v) => [v, regionIdOf(v)])]),
  };
}
