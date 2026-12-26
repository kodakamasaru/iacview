import { ANY_TARGET, PRESET, PRINCIPAL } from '../../../../model/schema.mjs';
import { refsOf, resourcesOfType } from '../../../../model/extract/plan/plan.mjs';
import { relation } from '../../../../model/extract/relations/relation.mjs';

const listOf = (value) => (Array.isArray(value) ? value : []);
const usable = (value) => typeof value === 'string' && value !== '';
const hasRules = (rules) => listOf(rules).length > 0;
const hasConditions = (rules, index) => ['require', 'exclude'].some((kind) => hasRules(rules.values?.[kind]) || refsOf(rules.expressions?.[kind], index).length > 0);

const APPLICATION = 'cloudflare_zero_trust_access_application';
const POLICY = 'cloudflare_zero_trust_access_policy';
const GROUP = 'cloudflare_zero_trust_access_group';
const SERVICE_TOKEN = 'cloudflare_zero_trust_access_service_token';
const IDENTITY_RULES = Object.freeze({ group: [GROUP, 'id'], service_token: [SERVICE_TOKEN, 'token_id'] });
const GRANTING = new Set(['allow', 'non_identity', 'bypass']);

function byId(index, type, id) {
  return usable(id) ? resourcesOfType(index, type).filter((r) => r.values?.id === id).map((r) => r.address) : [];
}

function principalsOfRule(rule, index) {
  return Object.entries(rule ?? {})
    .filter(([, value]) => value != null)
    .flatMap(([kind, value]) => {
      if (kind === 'everyone') return [PRINCIPAL.of('everyone')];
      if (kind in IDENTITY_RULES) {
        const [type, attr] = IDENTITY_RULES[kind];
        const found = byId(index, type, value[attr]);
        return found.length ? found : [PRINCIPAL.of(`${kind}:${value[attr] ?? '?'}`)];
      }
      const written = Object.values(value).find(usable);
      return [PRINCIPAL.of(written ? `${kind}:${written}` : kind)];
    });
}

const UNREAD = PRINCIPAL.of('unread');

const anyUnread = (mask) => mask === true || (mask != null && typeof mask === 'object' && Object.values(mask).some(anyUnread));

const writtenKinds = (rule) => Object.entries(rule ?? {}).filter(([, value]) => value != null);

function principalsOfPolicy(policy, index) {
  const grouped = refsOf(policy.expressions?.include, index).filter((a) => a !== policy.address && [GROUP, SERVICE_TOKEN].includes(index.get(a).type));
  const referencedTypes = new Set(grouped.map((a) => index.get(a).type));
  const resolvedByReference = (rule) => {
    const kinds = writtenKinds(rule);
    return kinds.length > 0 && kinds.every(([kind, value]) => kind in IDENTITY_RULES && referencedTypes.has(IDENTITY_RULES[kind][0]) && !usable(value[IDENTITY_RULES[kind][1]]));
  };
  const masks = policy.unknown?.include;
  const rules = listOf(policy.values?.include).map((rule, i) => ({ rule, mask: Array.isArray(masks) ? masks[i] : undefined })).filter(({ rule }) => !resolvedByReference(rule));
  const read = rules.flatMap(({ rule }) => principalsOfRule(rule, index));
  const unread = masks === true || rules.some(({ mask }) => anyUnread(mask));
  return [...new Set([...grouped, ...read, ...(unread ? [UNREAD] : [])])];
}

function policiesOf(app, index) {
  const referenced = refsOf(app.expressions?.policies, index)
    .map((a) => index.get(a))
    .filter((r) => r.type === POLICY);
  const known = new Set(referenced.map((r) => r.values?.id).filter(usable));
  const byValue = listOf(app.values?.policies).flatMap((p) => (usable(p?.id) && !known.has(p.id) ? resourcesOfType(index, POLICY).filter((r) => r.values?.id === p.id) : []));
  const inline = listOf(app.values?.policies)
    .filter((p) => hasRules(p?.include))
    .map((p, i) => ({ address: app.address, key: `${app.address}#${i}`, values: p, expressions: {}, unknown: app.unknown?.policies?.[i] }));
  return [...referenced, ...byValue].map((r) => ({ address: r.address, key: r.address, values: r.values ?? {}, expressions: r.expressions, unknown: r.unknown })).concat(inline);
}

function accessGrants(index) {
  return resourcesOfType(index, APPLICATION).flatMap((app) =>
    policiesOf(app, index)
      .filter((policy) => GRANTING.has(policy.values.decision))
      .flatMap((policy) => {
        const conditional = hasConditions(policy, index);
        return principalsOfPolicy(policy, index).map((from) =>
          relation({
            type: 'grant',
            from,
            to: app.address,
            detail: { scope: { targets: 'listed', actions: 'listed' }, actions: [policy.values.decision], services: [], ...(conditional ? { conditional } : {}), ...(from === UNREAD ? { unread: true } : {}) },
            evidence: [{ text: 'Access ポリシー', address: policy.address }],
            key: `${policy.key}>${app.address}`,
          }),
        );
      }),
  );
}

function groupGrants(index) {
  return resourcesOfType(index, GROUP).flatMap((group) => {
    const conditional = hasConditions(group, index);
    return principalsOfPolicy(group, index).map((from) =>
      relation({
        type: 'grant',
        from,
        to: group.address,
        detail: { scope: { targets: 'listed', actions: 'listed' }, actions: ['member'], services: [], ...(conditional ? { conditional } : {}), ...(from === UNREAD ? { unread: true } : {}) },
        evidence: [{ text: 'Access グループ', address: group.address }],
        key: `${group.address}>${from}`,
      }),
    );
  });
}

function resourcesOfPolicy(resources) {
  if (typeof resources !== 'string') return resources && typeof resources === 'object' ? resources : null;
  try {
    return JSON.parse(resources);
  } catch {
    return null;
  }
}

const RESOURCE_KEY = /^com\.cloudflare\.api\.(?:account|user)(?:\.zone)?\.(.+)$/;

function scopedTargets(resources, index) {
  return Object.entries(resources).flatMap(([key, inner]) => {
    if (inner && typeof inner === 'object') return scopedTargets(inner, index);
    const id = key.match(RESOURCE_KEY)?.[1];
    if (id === '*') return [{ to: ANY_TARGET, targets: 'all' }];
    const zones = resourcesOfType(index, 'cloudflare_zone').filter((z) => z.values?.id === id);
    if (zones.length) return zones.map((z) => ({ to: z.address, targets: 'listed' }));
    return [{ to: PRESET.of(key), targets: 'unknown' }];
  });
}

const TOKENS = ['cloudflare_api_token', 'cloudflare_account_token'];

function tokenGrants(index) {
  return TOKENS.flatMap((type) => resourcesOfType(index, type)).flatMap((token) =>
    listOf(token.values?.policies)
      .filter((p) => p?.effect !== 'deny')
      .flatMap((p, i) => {
        const resources = resourcesOfPolicy(p?.resources);
        const targets = resources ? scopedTargets(resources, index) : [{ to: ANY_TARGET, targets: 'unknown', unread: true }];
        return targets.map(({ to, targets: scope, unread }) =>
          relation({
            type: 'grant',
            from: token.address,
            to,
            detail: { scope: { targets: scope, actions: 'unknown' }, actions: [], services: [], ...(unread ? { unread } : {}) },
            evidence: [{ text: 'API トークンのポリシー', address: token.address }],
            key: `${token.address}#${i}>${to}`,
          }),
        );
      }),
  );
}

function memberGrants(index) {
  return resourcesOfType(index, 'cloudflare_account_member').flatMap((member) => {
    const email = member.values?.email ?? member.values?.user?.email;
    const from = usable(email) ? PRINCIPAL.of(`email:${email}`) : member.address;
    const roles = listOf(member.values?.roles).filter(usable);
    return (roles.length ? roles : ['member']).map((role) =>
      relation({
        type: 'grant',
        from,
        to: PRESET.of(role),
        detail: { scope: { targets: 'unknown', actions: 'unknown' }, actions: [], services: [] },
        evidence: [{ text: 'アカウントのメンバー', address: member.address }],
        key: `${member.address}>${role}`,
      }),
    );
  });
}

export const grantRelations = (index) => [...accessGrants(index), ...groupGrants(index), ...tokenGrants(index), ...memberGrants(index)];
