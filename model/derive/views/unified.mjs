import { ANY_TARGET, INTERNET_ID, strongerBasis, weakerBasis } from '../../schema.mjs';
import { pairKey } from '../edges.mjs';
import { isRegionId, isScopeId, isServiceFrameId, scopeService, serviceFrameId } from '../nodes/ids.mjs';

const NOT_A_RESOURCE = new Set(['preset', 'principal', 'wildcard']);

const isResource = (n) => n && n.role !== 'identity' && n.role !== 'delivery' && n.category !== 'operations' && !NOT_A_RESOURCE.has(n.type) && n.id !== ANY_TARGET;

function permissionEdges(permission, isKept) {
  const usersOf = permission.edges.filter((e) => e.kind === 'runs-as').reduce((acc, e) => acc.set(e.target, [...(acc.get(e.target) ?? []), e]), new Map());
  const viaRole = permission.edges
    .filter((e) => e.kind === 'allow')
    .flatMap((allow) =>
      (usersOf.get(allow.source) ?? []).map((assume) => ({
        ...allow,
        id: `perm:${assume.source}->${allow.target}`,
        source: assume.source,
        evidence: [...assume.evidence, ...allow.evidence],
        basis: weakerBasis(assume.basis, allow.basis),
        inferred: assume.inferred || allow.inferred,
        via: [...assume.via, ...allow.via],
      })),
    );
  const resourcePolicies = permission.edges.filter((e) => e.kind === 'resource-policy').map((e) => ({ ...e, id: `rp:${e.source}->${e.target}` }));
  const merged = [...viaRole, ...resourcePolicies]
    .filter((e) => e.source !== e.target && isKept(e.source) && isKept(e.target))
    .reduce((acc, e) => {
      const prev = acc.get(e.id);
      return new Map(acc).set(
        e.id,
        prev
          ? {
              ...prev,
              evidence: [...prev.evidence, ...e.evidence],
              actions: [...new Set([...(prev.actions ?? []), ...(e.actions ?? [])])],
              basis: strongerBasis(prev.basis, e.basis),
              inferred: prev.inferred && e.inferred,
              via: [...new Set([...prev.via, ...e.via])],
            }
          : e,
      );
    }, new Map());
  return [...merged.values()].map((e) => ({ ...e, layer: 'permission' }));
}

function broadEdges(permission, isKept, targetsOf, parents) {
  const usersOf = Map.groupBy(
    permission.edges.filter((e) => e.kind === 'runs-as' && isKept(e.source)),
    (e) => e.target,
  );
  const edges = permission.edges
    .filter((e) => e.kind === 'allow-broad')
    .flatMap((grant) =>
      (usersOf.get(grant.source) ?? []).flatMap((assume) =>
        targetsOf(grant.target)
          .filter((target) => target !== assume.source && parents[assume.source] !== target)
          .map((target) => ({
            ...grant,
            id: `broad:${assume.source}->${target}`,
            source: assume.source,
            target,
            layer: 'permission',
            basis: weakerBasis(assume.basis, grant.basis),
            inferred: assume.inferred || grant.inferred,
            via: [...assume.via, ...grant.via],
            evidence: [...assume.evidence, ...grant.evidence],
          })),
      ),
    );
  const merged = edges.reduce((acc, e) => {
    const prev = acc.get(e.id);
    const next = prev
      ? { ...prev, label: [...new Set([prev.label, e.label])].join(', '), via: [...new Set([...prev.via, ...e.via])], evidence: [...prev.evidence, ...e.evidence] }
      : e;
    return new Map(acc).set(e.id, next);
  }, new Map());
  return [...merged.values()];
}

const samePorts = (a, b) => a.protocol === b.protocol && a.from === b.from && a.to === b.to;

function withCoverage(edges, portsOf = () => undefined) {
  const pairOf = (e) => pairKey(e.source, e.target);
  const dataByPair = Map.groupBy(
    edges.filter((e) => e.layer === 'data'),
    pairOf,
  );
  const portsIn = (e) => (e.via ?? []).map(portsOf).filter(Boolean);
  const sameTraffic = (e, d) => {
    const [allowed, used] = [portsIn(e), portsIn(d)];
    const within = (xs, ys) => xs.every((x) => ys.some((y) => samePorts(x, y)));
    return e.layer === 'network' && d.source === e.source && d.target === e.target && allowed.length > 0 && used.length > 0 && within(allowed, used) && within(used, allowed);
  };
  const covered = edges.map((e) => {
    if (e.layer === 'data' || !e.via?.length) return e;
    const covering = (dataByPair.get(pairOf(e)) ?? []).filter((d) => e.via.every((v) => d.via?.includes(v)) || sameTraffic(e, d));
    return covering.length ? { ...e, coveredBy: covering.map((d) => d.id) } : e;
  });
  const absorbing = covered.filter((e) => e.coveredBy && e.layer === 'network');
  return covered.map((d) => {
    const more = absorbing.filter((e) => e.coveredBy.includes(d.id) && !e.via.every((v) => d.via?.includes(v)));
    return more.length ? { ...d, evidence: [...d.evidence, ...more.flatMap((e) => e.evidence)] } : d;
  });
}

const SORTS_LAST = '\uffff';

function flowComponents(dataEdges, isMember) {
  const parent = new Map();
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const add = (x) => parent.has(x) || parent.set(x, x);
  dataEdges
    .filter((e) => isMember(e.source) && isMember(e.target))
    .forEach((e) => {
      add(e.source);
      add(e.target);
      const [a, b] = [find(e.source), find(e.target)].sort();
      if (a !== b) parent.set(b, a);
    });
  return new Map([...parent.keys()].map((x) => [x, find(x)]));
}

function serviceFrames(leaves, placement, byId, connected) {
  const frameOf = (id) => serviceFrameId(placement[id], byId.get(id).type);
  const byFrame = leaves.reduce((acc, id) => acc.set(frameOf(id), [...(acc.get(frameOf(id)) ?? []), id]), new Map());
  const kept = [...byFrame.entries()].filter(([, members]) => members.length > 1);
  const extraNodes = kept.map(([frame, members]) => {
    const sample = byId.get(members[0]);
    return { id: frame, type: sample.type, kind: sample.kind, name: `${members.length} 個`, category: sample.category, summary: '', attrs: {}, settings: [] };
  });
  const parents = Object.fromEntries(kept.flatMap(([frame, members]) => [...members.map((id) => [id, frame]), [frame, placement[members[0]]]]));
  const collapsed = kept.filter(([, members]) => members.every((id) => !connected.has(id))).map(([frame]) => frame);
  return { parents, extraNodes, collapsed };
}

export function buildUnifiedView(views, nodes, regionId, facets = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Set(Object.values(views.network.parents));
  const isKept = (id) => id === INTERNET_ID || groups.has(id) || isResource(byId.get(id));

  const iamEdges = permissionEdges(views.permission, isKept);
  const dataEdges = views.data.edges.filter((e) => isKept(e.source) && isKept(e.target)).map((e) => ({ ...e, layer: 'data' }));
  const networkEdges = views.network.edges.filter((e) => isKept(e.source) && isKept(e.target)).map((e) => ({ ...e, layer: 'network' }));
  const edges = withCoverage([...networkEdges, ...dataEdges, ...iamEdges], facets.portsOf);

  const baseNodes = [...new Set([...views.network.nodes, ...edges.flatMap((e) => [e.source, e.target]), ...nodes.map((n) => n.id)])].filter(
    (id) => isKept(id) && !isScopeId(id),
  );
  const regionOf = facets.regionOf ?? (() => regionId);
  const isRegion = (id) => id === regionId || isRegionId(id);
  const outsideVpc = baseNodes.filter((id) => !(id in views.network.parents) && !isRegion(id) && id !== INTERNET_ID && !groups.has(id));
  const placement = { ...views.network.parents, ...Object.fromEntries(outsideVpc.map((id) => [id, regionOf(id)])) };
  const withRegion = [...new Set([...baseNodes, ...outsideVpc.map(regionOf)])];

  const connected = new Set(edges.flatMap((e) => [e.source, e.target]));
  const leaves = withRegion.filter((id) => id in placement && !groups.has(id) && !isRegion(id));
  const service = serviceFrames(leaves, placement, byId, connected);

  const component = flowComponents(dataEdges, (id) => leaves.includes(id));
  const setKey = (names) => (names?.length ? [...names].sort().join(' + ') : SORTS_LAST);
  const sortKey = (id) => [component.get(id) ?? SORTS_LAST, setKey(facets.firewalls?.[id]), setKey(facets.roles?.[id]), byId.get(id)?.name ?? id];
  const compare = (a, b) => {
    const [ka, kb] = [sortKey(a), sortKey(b)];
    const i = ka.findIndex((k, n) => k !== kb[n]);
    return i < 0 ? 0 : ka[i] < kb[i] ? -1 : 1;
  };
  const ordered = [...withRegion.filter((id) => !leaves.includes(id)), ...[...leaves].sort(compare)];

  const parents = { ...placement, ...service.parents };
  const targetsOf = (scope) => {
    const name = scopeService(scope);
    const members = name === '*' ? [] : leaves.filter((id) => facets.services?.[id] === name);
    if (members.length === 0) return [scope];
    return [...new Set(members.map((id) => (parents[id] && isServiceFrameId(parents[id]) ? parents[id] : id)))];
  };
  const broad = broadEdges(views.permission, isKept, targetsOf, parents);
  const inFrames = new Set(Object.values(parents));
  const onlyRegions = ordered.every(isRegion);
  const isEmptyRegion = (id) => isRegion(id) && !inFrames.has(id);
  return {
    nodes: [...ordered.filter((id) => onlyRegions || !isEmptyRegion(id)), ...service.extraNodes.map((n) => n.id)],
    parents,
    edges: [...edges, ...broad.filter((e) => !isScopeId(e.target))],
    collapsed: service.collapsed,
    serviceFrames: service.extraNodes.map((n) => n.id),
    extraNodes: service.extraNodes,
  };
}
