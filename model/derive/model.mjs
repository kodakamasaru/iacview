import { lookup } from '../facts/lookup.mjs';
import { endpointValue, INTERNET_ID } from '../schema.mjs';
import { buildDataView, framedDataView } from './views/dataflow.mjs';
import { buildDeployView } from './views/deploy.mjs';
import { INDEX_SECTIONS, mainDisplay, managedPurposesOf, policyUrlOf, typeLabel, withDisplay } from './display.mjs';
import { commonPrefix } from './edges.mjs';
import { resourceFrames } from './nodes/frames.mjs';
import { baselinePurposes } from './views/permission/grants.mjs';
import { accountId, isRegionId, isTierId } from './nodes/ids.mjs';
import { indexFacets } from './views/indexFacets.mjs';
import { buildNetworkView } from './views/network.mjs';
import { accountNode, disambiguate, regionNode, resourceNode, syntheticNode, withEgress, withNotes } from './nodes/nodes.mjs';
import { buildPermissionView } from './views/permission/permission.mjs';
import { permissionTable } from './views/permission/permissionTable.mjs';
import { buildUnifiedView } from './views/unified.mjs';
import { unresolvedReferences } from './nodes/unresolved.mjs';

const EMPTY_REASON = Object.freeze({
  network: 'ネットワーク内のリソースなし',
  permission: '権限の定義なし',
  data: '依存なし',
  flow: '依存なし',
  deploy: 'デプロイの定義なし',
  index: 'リソースなし',
});

function withEmptyReason(name, view, groupIds) {
  const hasContent = view.edges.length > 0 || view.nodes.some((id) => !groupIds.has(id));
  return hasContent ? view : { ...view, nodes: [], parents: {}, edges: [], empty: EMPTY_REASON[name] };
}

function sortedForIndex(nodes) {
  const rank = new Map(INDEX_SECTIONS.map((s, i) => [s.key, i]));
  const keyOf = (n) => [n.family ?? n.kind, n.kind, n.name];
  return nodes.toSorted((a, b) => rank.get(a.section) - rank.get(b.section) || keyOf(a).map((k, i) => k.localeCompare(keyOf(b)[i])).find(Boolean) || 0);
}

function displayOfOwners(f, nodeResources, frames, groupNodes, permission, main) {
  const grantors = permission.edges.flatMap((e) => [e.source, ...e.evidence.map((ev) => ev.address)].map(f.resource).filter(Boolean).map((r) => ({ id: e.target, r })));
  const ownedBy = new Map([
    ...Map.groupBy(nodeResources, (r) => accountId(frames.accountOf(r))),
    ...Map.groupBy(nodeResources, (r) => frames.regionIdOf(r.id)),
    ...groupNodes.map((g) => [g.id, g.attrs.subnets.map((s) => f.resource(s.address))]),
    ...[...Map.groupBy(grantors, (g) => g.id)].map(([id, list]) => [id, list.map((g) => g.r)]),
  ]);
  return (id) => mainDisplay((ownedBy.get(id) ?? []).map((r) => r.type), main);
}

export function deriveModel(facts, findings = []) {
  const f = lookup(facts);
  const { region } = facts.meta;
  const nodeResources = facts.resources.filter((r) => r.node);
  const nodeIds = new Set(nodeResources.map((r) => r.id));
  const prefix = commonPrefix(nodeResources.map((r) => r.displayName));
  const main = mainDisplay(nodeResources.map((r) => r.type));
  const shownResources = facts.resources.filter((r) => r.node || (r.managed && r.role === 'delivery'));
  const frames = resourceFrames(f, region, nodeResources, main.name);
  const { accounts, multiAccount, primaryRegionId, regionIdOf, regionFrames, accountIdOfRegion, withAccounts } = frames;

  const { groupNodes, notes, frameEdges, view: network } = buildNetworkView(f, nodeIds, regionIdOf, primaryRegionId);
  const permission = buildPermissionView(f, nodeIds);
  const data = framedDataView(f, buildDataView(f, nodeIds, network.edges, frameEdges), network, regionIdOf, primaryRegionId, nodeIds);

  const offPath = (id) => id === INTERNET_ID || f.resource(id)?.offPath === true;
  const flowEdges = data.edges.filter((e) => !offPath(e.source) && !offPath(e.target));
  const flow = { nodes: [...new Set(flowEdges.flatMap((e) => [e.source, e.target]))], parents: {}, edges: flowEdges };
  const deploy = buildDeployView(f, data, new Set(shownResources.map((r) => r.id)));
  const index = { nodes: shownResources.map((r) => r.id), parents: {}, edges: [] };

  const displayFor = displayOfOwners(f, nodeResources, frames, groupNodes, permission, main);
  const groupIds = new Set([...regionFrames.map((frame) => frame.id), ...groupNodes.map((g) => g.id), ...[...nodeIds].filter((id) => f.roleOf(id) === 'network')]);
  const views = Object.fromEntries(Object.entries({ index, network, permission, data, flow, deploy }).map(([name, v]) => [name, withEmptyReason(name, v, groupIds)]));
  const referenced = new Set(Object.values(views).flatMap((v) => v.nodes));
  const typeOfAddress = (address) => facts.configs?.[address]?.type ?? f.resource(address)?.type;
  const holderTypeOf = (id) => permission.edges.filter((e) => e.source === id).flatMap((e) => e.evidence.map((ev) => typeOfAddress(ev.address))).find(Boolean);
  const synthetic = [...referenced]
    .filter((id) => !nodeIds.has(id) && !isTierId(id) && !isRegionId(id))
    .map((id) => syntheticNode(id, main, holderTypeOf(id)))
    .filter(Boolean);

  const accountNodes = multiAccount ? accounts.map((a) => accountNode(a, nodeResources.some((r) => r.account === a), facts.meta.accounts ?? {}, displayFor(accountId(a)))) : [];
  const named = disambiguate([...shownResources.map((r) => resourceNode(r, prefix)), ...accountNodes, ...regionFrames.map((frame) => regionNode(frame.id, frame.name)), ...groupNodes, ...synthetic], f);
  const namedById = new Map(named.map((n) => [n.id, n]));
  const labelOf = (id) => {
    const n = namedById.get(id);
    return n ? `${n.kind} ${n.name}` : id;
  };
  const images = f.relations('uses-task-definition').flatMap((t) => f.out('uses-image', t.to).map((i) => ({ source: t.from, target: i.to })));
  const unresolved = unresolvedReferences(f, nodeIds, [...data.edges, ...deploy.edges, ...images]);
  const withUnresolved = (n) => (unresolved.has(n.id) ? { ...n, unresolvedReferences: unresolved.get(n.id) } : n);
  const nodes = named.map((n) => withUnresolved(withEgress(withNotes(n, notes, labelOf), f, labelOf)));

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const portsById = new Map(facts.relations.filter((r) => r.detail?.ports).map((r) => [r.id, r.detail.ports]));
  const nameOf = (address) => nodeById.get(address)?.name ?? f.resource(address)?.values?.name ?? endpointValue(address);
  const facets = {
    firewalls: Object.fromEntries([...nodeIds].map((id) => [id, f.out('in-firewall', id).map((r) => nameOf(r.to))]).filter(([, firewalls]) => firewalls.length)),
    roles: f.relations('runs-as').reduce((acc, b) => ({ ...acc, [b.from]: [...new Set([...(acc[b.from] ?? []), nameOf(b.to)])] }), {}),
    services: Object.fromEntries(nodeResources.filter((r) => r.service).map((r) => [r.id, r.service])),
    regionOf: regionIdOf,
    portsOf: (id) => portsById.get(id),
  };
  const { extraNodes, ...builtUnified } = buildUnifiedView(views, nodes.filter((n) => n.type !== 'account'), primaryRegionId, facets);
  const unsupported = Object.entries(facts.meta.unsupported ?? {}).map(([type, count]) => `${type} ${count} 件`).join('、');
  const unified = nodeResources.length === 0 && unsupported ? { ...builtUnified, nodes: [], parents: {}, edges: [], serviceFrames: [], empty: `未対応のリソース（${unsupported}）` } : builtUnified;
  const displayed = [...nodes, ...extraNodes].map((n) => withDisplay(n, displayFor(n.id)));
  const indexNodes = sortedForIndex(displayed.filter((n) => views.index.nodes.includes(n.id)));
  const facetsOf = indexFacets(indexNodes, {
    ...main.facets,
    sections: INDEX_SECTIONS,
    isNetwork: (id) => f.roleOf(id) === 'network',
    parents: network.parents,
    nameOf,
    regionOf: (id) => nameOf(regionIdOf(id)),
    accountOf: (id) => nameOf(accountIdOfRegion.get(regionIdOf(id))),
    firewalls: facets.firewalls,
    roles: facets.roles,
    findings,
  });
  const relationById = new Map(['grant', 'resource-policy'].flatMap((type) => f.relations(type)).map((r) => [r.id, r]));
  const table = permissionTable(views.permission, {
    kindOf: (id) => nodeById.get(id)?.kind ?? id,
    relationOf: (id) => relationById.get(id),
    trustedBy: (id) => f.resource(id)?.trustedBy ?? [],
    typeOf: (id) => f.resource(id)?.type,
    assumable: (id) => f.resource(id)?.trustedBy !== undefined,
    serviceOf: (id) => f.resource(id)?.service,
    baselineOf: (role) => baselinePurposes(f, role),
    grants: f.relations('grant'),
    resourceIds: displayed.filter((n) => f.resource(n.id)).map((n) => n.id),
    nameOf,
    policyName: (address) => facts.configs?.[address]?.name ?? nameOf(address),
    policyUrl: (name, address) => policyUrlOf(name, typeOfAddress(address)),
    purposesOf: (name, address) => managedPurposesOf(name, typeOfAddress(address)),
  });
  return {
    meta: { region, generatedFrom: facts.meta.generatedFrom, toolVersion: facts.meta.toolVersion, unsupported: facts.meta.unsupported, unreadModules: facts.meta.unreadModules ?? [] },
    nodes: displayed,
    sources: facts.sources,
    sourceAliases: facts.sourceAliases,
    configs: Object.fromEntries(Object.entries(facts.configs ?? {}).map(([address, c]) => [address, { ...c, kind: typeLabel(c.type) }])),
    findings,
    views: Object.fromEntries(Object.entries({ ...views, unified, permission: { ...views.permission, table }, index: { ...views.index, nodes: indexNodes.map((n) => n.id), facets: facetsOf } }).map(([name, v]) => [name, withAccounts(v)])),
  };
}
