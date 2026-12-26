import { inAddressOrder } from './plan/plan-order.mjs';
import { instanceKey, moduleKeys, stripIndex } from './plan/address.mjs';
import { preparedBy } from './plan/synthesized.mjs';
import { indexPlan, allRefsOf, shownOf } from './plan/plan.mjs';
import { sensitiveExpressions, sensitiveStrings } from './secrets/sensitive.mjs';
import { CLOUDS, NO_CLOUD, cloudOf, displayNameOf, isNodeResource } from './clouds.mjs';
import { FACTS_SCHEMA, INTERNET_ID } from '../schema.mjs';
import { configOf } from './config.mjs';
import { maskFacts } from './secrets/mask.mjs';
import { EXTRACT_RULES, internetRelations } from './relations/relation.mjs';
import { maskExpressions } from '../../iac/terraform/source.mjs';


function uniqueIds(relations) {
  const taken = new Set();
  return relations.map((r) => {
    let id = r.id;
    for (let n = 2; taken.has(id); n += 1) id = `${r.id}~${n}`;
    taken.add(id);
    return id === r.id ? r : { ...r, id };
  });
}

function withKeyNameBasis(relations, index) {
  const sourcesOf = (r) => [r.from, ...r.evidence.map((e) => e.address)].map((a) => index.get(a)).filter(Boolean);
  const guessed = (r, field) => sourcesOf(r).some((source) => source[field]?.has(r.to) || source[field]?.has(r.from));
  const ruleOf = (r) => {
    if (guessed(r, 'keyNamed')) return EXTRACT_RULES.keyNameInAddress;
    if (guessed(r, 'soleTargets')) return EXTRACT_RULES.soleCandidate;
    return guessed(r, 'valueTargets') ? EXTRACT_RULES.valueInAttribute : null;
  };
  return relations.map((r) => (r.basis !== 'inferred' && ruleOf(r) ? { ...r, basis: 'inferred', rule: ruleOf(r) } : r));
}

const unreadCount = (r) => r.unreadExpressions?.size ?? 0;

function withConditionBasis(relations, index) {
  const conditional = (r) => [r.from, r.to, ...r.evidence.map((e) => e.address)].some((a) => index.get(a)?.conditional);
  return relations.map((r) => (r.basis !== 'inferred' && conditional(r) ? { ...r, basis: 'inferred', rule: EXTRACT_RULES.conditionUnread } : r));
}

function peripheralReferences(index) {
  const peripheral = [...index.values()].filter((r) => !isNodeResource(r));
  return Map.groupBy(peripheral.flatMap((r) => allRefsOf(r.expressions, index).map((target) => ({ target, address: r.address }))), (ref) => ref.target);
}

function relatedResources(address, index, peripheral) {
  const referencing = (peripheral.get(address) ?? []).map((ref) => ref.address).filter((a) => a !== address);
  const referenced = allRefsOf(index.get(address).expressions, index).filter((a) => !isNodeResource(index.get(a)));
  return { uses: [...new Set(referenced)], related: [...new Set([...referenced, ...referencing])] };
}

function nameHints(r) {
  const moduleName = r.modulePath?.split('.').filter((p) => p !== 'module').at(-1);
  return [instanceKey(r.address), moduleName, r.name, ...moduleKeys(r.address).toReversed()].map((hint) => hint ?? null);
}

function sourceAliases(index, sources) {
  return Object.fromEntries([...index.keys()].filter((a) => !sources[a] && sources[stripIndex(a)]).map((a) => [a, stripIndex(a)]));
}

const withoutEmptyItems = (setting) => (setting.items ? { ...setting, items: setting.items.filter((item) => item != null) } : setting);

function resourceFact(r, { index, ctxs, sources, isNode, plan, exposure, unknownIdentities, regions, peripheral }) {
  const cloud = cloudOf(r.type);
  const region = cloud.region(r, plan);
  const account = cloud.account(plan, r.providerKey, r);
  const role = cloud.role(r);
  const variant = cloud.variant(r);
  const base = {
    id: r.address,
    type: r.type,
    managed: r.mode === 'managed',
    name: r.name,
    nameHints: nameHints(r),
    node: isNode,
    displayName: cloud.displayName(r),
    values: cloud.factValues(r),
    service: cloud.service(r.type),
    ...(role ? { role } : {}),
    ...(variant ? { variant } : {}),
    ...(cloud.networkOnly(r) ? { networkOnly: true } : {}),
    ...(cloud.offPath(r) ? { offPath: true } : {}),
    ...(region ? { region } : {}),
    ...(!region && regions.of.has(cloud) && regions.of.get(cloud) !== regions.main ? { primaryRegion: regions.of.get(cloud) } : {}),
    ...(account ? { account } : {}),
  };
  if (!isNode && !(base.managed && role === 'delivery')) return base;
  const { summary, settings, trustedBy } = cloud.settings({ ...r, ...shownOf(r) }, { index, ctx: ctxs.get(cloud), sources });
  return { ...base, ...(exposure.has(r.address) ? { exposure: exposure.get(r.address) } : {}), ...(unknownIdentities.has(r.address) ? { identity: 'unknown' } : {}), summary, settings: settings.map(withoutEmptyItems), ...(trustedBy ? { trustedBy } : {}), ...relatedResources(r.address, index, peripheral) };
}

function unsupportedResources(index) {
  const unread = [...index.values()].filter((r) => r.mode === 'managed' && !cloudOf(r.type).reads(r.type));
  return Object.fromEntries([...Map.groupBy(unread, (r) => r.type).entries()].map(([type, list]) => [type, list.length]));
}

function mainCloud(nodeResources, index) {
  const placed = nodeResources.filter((r) => !cloudOf(r.type).detached);
  const owned = [...index.values()].filter((r) => cloudOf(r.type) !== NO_CLOUD);
  const counts = Map.groupBy(placed.length ? placed : nodeResources.length ? nodeResources : owned, (r) => cloudOf(r.type));
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? NO_CLOUD;
}

function primaryRegions(nodeResources, plan, index) {
  const clouds = [...new Set(nodeResources.map((r) => cloudOf(r.type)))];
  return { main: mainCloud(nodeResources, index).primaryRegion(plan, index), of: new Map(clouds.map((cloud) => [cloud, cloud.primaryRegion(plan, index)])) };
}

function maskKeepingRelationIdsDistinct(facts, secrets, addresses) {
  const masked = maskFacts(facts, secrets, addresses);
  return { ...masked, relations: uniqueIds(masked.relations) };
}

const alwaysMarkedAttrsOf = (type, values) => cloudOf(type).alwaysMarkedSensitive?.(type, values) ?? [];
const schemaSensitiveOf = (type) => cloudOf(type).schemaSensitive?.(type) ?? [];

export function extractFacts(writtenPlan, rawSources = {}, scanned = {}) {
  const plan = inAddressOrder(writtenPlan);
  const secrets = sensitiveStrings(plan, alwaysMarkedAttrsOf, schemaSensitiveOf);
  const hidden = sensitiveExpressions(plan, scanned.locals);
  const sources = Object.fromEntries(Object.entries(rawSources).map(([k, s]) => [k, { ...s, code: maskExpressions(s.code, hidden.get(k) ?? []) }]));
  const index = CLOUDS.reduce((acc, cloud) => preparedBy(cloud, acc), indexPlan(plan, { ...scanned, identifierAttrs: CLOUDS.flatMap((cloud) => cloud.identifierAttrs ?? []) }));
  const nodeResources = [...index.values()].filter(isNodeResource);
  const nodeIds = new Set(nodeResources.map((r) => r.address));
  const ctxs = new Map(CLOUDS.map((cloud) => [cloud, cloud.context(index, rawSources, secrets, scanned.localTexts ?? {})]));
  const nodesOf = (cloud) => nodeResources.filter((r) => cloud.owns(r.type));

  const written = withKeyNameBasis(
    CLOUDS.flatMap((cloud) => cloud.relations({ index, ctx: ctxs.get(cloud), sources: rawSources, nodes: nodesOf(cloud), isNode: isNodeResource })),
    index,
  );
  const exposures = CLOUDS.map((cloud) => cloud.exposure({ index, ctx: ctxs.get(cloud), nodes: nodesOf(cloud), relations: written }));
  const states = new Map(exposures.flatMap((e) => [...e.states]));
  const unknownIdentities = new Set(CLOUDS.flatMap((cloud) => cloud.unreadIdentities?.({ index }) ?? []));
  const relations = uniqueIds(withConditionBasis([...written, ...internetRelations(exposures.flatMap((e) => e.accesses), INTERNET_ID)], index));

  const mentioned = new Set(relations.flatMap((r) => [r.from, r.to]));
  const regions = primaryRegions(nodeResources, plan, index);
  const peripheral = peripheralReferences(index);
  const resources = [...index.values()]
    .filter((r) => nodeIds.has(r.address) || mentioned.has(r.address) || (r.mode === 'managed' && cloudOf(r.type).structural.has(r.type)))
    .map((r) => resourceFact(r, { index, ctxs, sources, isNode: nodeIds.has(r.address), plan, exposure: states, unknownIdentities, regions, peripheral }));

  return maskKeepingRelationIdsDistinct({
    schema: FACTS_SCHEMA,
    meta: {
      region: regions.main,
      accounts: Object.assign({}, ...CLOUDS.map((cloud) => cloud.accountAliases(plan))),
      generatedFrom: plan.generated_from ?? null,
      toolVersion: plan.terraform_version,
      unsupported: unsupportedResources(index),
      unreadModules: scanned.unreadModules ?? [],
      unreadReferences: [...index.values()].reduce((n, r) => n + unreadCount(r), 0),
    },
    resources,
    relations,
    sources,
    sourceAliases: sourceAliases(index, sources),
    configs: Object.fromEntries([...index.values()].map((r) => [r.address, { type: r.type, name: displayNameOf(r), config: configOf(r, secrets), refs: allRefsOf(r.expressions, index) }])),
  }, secrets, new Set([...index.keys()].flatMap((address) => [address, stripIndex(address)])));
}
