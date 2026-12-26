import { blocksOf, refsAtKeys, refsOf, refsOfType, resourcesOfType, valueAt, UNKNOWN } from '../../../../model/extract/plan/plan.mjs';
import { unreadText } from '../../../../iac/terraform/unknown.mjs';
import { withManagedTwins } from '../twins.mjs';
import { isNodeResource } from '../types/catalog.mjs';
import { denyStatementsOf, inlineDenyStatementsOf, statementsOf, inlinePoliciesOf, managedPolicyOf, policyContext } from './policy.mjs';
import { resourcesForArn } from '../arn.mjs';
import { maskText } from '../../../../model/extract/config.mjs';
import { ANY_TARGET, EXTERNAL, PRESET } from '../../../../model/schema.mjs';

const NESTED_ROLE = /(?:^|_)role(?:_arn)?$|^sns_caller_arn$|^credentials_arn$/;

const ROLE_ATTRIBUTES = Object.freeze({
  role: '実行ロール',
  role_arn: 'サービスロール',
  service_role: 'サービスロール',
  iam_role_arn: 'サービスロール',
  execution_role_arn: '実行ロール',
  task_role_arn: 'タスクロール',
  node_role_arn: 'ノードロール',
  iam_roles: '関連付けたロール',
  compute_role_arn: '実行ロール',
  iam_service_role_arn: 'サービスロール',
  instance_role_arn: 'インスタンスロール',
  service_role_arn: 'サービスロール',
  execution_role: '実行ロール',
  agent_resource_role_arn: 'サービスロール',
  pod_execution_role_arn: '実行ロール',
  memory_execution_role_arn: '実行ロール',
  data_access_role_arn: 'サービスロール',
  service_execution_role: '実行ロール',
  service_execution_role_arn: '実行ロール',
  pipeline_role_arn: 'サービスロール',
});

export function roleBindings(index) {
  const nodes = [...index.values()].filter(isNodeResource);
  const direct = nodes.flatMap((r) =>
    Object.entries(ROLE_ATTRIBUTES).flatMap(([attr, as]) =>
      refsOfType(r.expressions[attr], index, 'aws_iam_role').map((role) => ({ compute: r.address, role, as, evidence: r.address })),
    ),
  );
  const nestedOf = (bound) => nodes.flatMap((r) =>
    [...new Set(refsAtKeys(r.expressions, (key) => NESTED_ROLE.test(key), index))]
      .filter((role) => index.get(role).type === 'aws_iam_role' && !bound.has(`${r.address}|${role}`))
      .map((role) => ({ compute: r.address, role, as: 'サービスロール', evidence: r.address })),
  );
  const ecs = resourcesOfType(index, 'aws_ecs_service').flatMap((svc) =>
    withManagedTwins(refsOfType(svc.expressions.task_definition, index, 'aws_ecs_task_definition'), index).flatMap((td) => {
      const def = index.get(td).expressions;
      return [
        ...refsOfType(def.task_role_arn, index, 'aws_iam_role').map((role) => ({ compute: svc.address, role, as: 'タスクロール', evidence: td })),
        ...refsOfType(def.execution_role_arn, index, 'aws_iam_role').map((role) => ({ compute: svc.address, role, as: 'タスク実行ロール', evidence: td })),
      ];
    }),
  );
  const viaProfile = (inst, expr) =>
    refsOfType(expr, index, 'aws_iam_instance_profile').flatMap((ip) =>
      refsOfType(index.get(ip).expressions.role, index, 'aws_iam_role').map((role) => ({ compute: inst.address, role, as: 'インスタンスプロファイル', evidence: ip })),
    );
  const ec2 = resourcesOfType(index, 'aws_instance').flatMap((inst) => viaProfile(inst, inst.expressions.iam_instance_profile));
  const emr = resourcesOfType(index, 'aws_emr_cluster').flatMap((c) => viaProfile(c, c.expressions.ec2_attributes?.[0]?.instance_profile));
  const scheduler = resourcesOfType(index, 'aws_scheduler_schedule').flatMap((s) =>
    refsOfType(s.expressions.target?.[0]?.role_arn, index, 'aws_iam_role').map((role) => ({ compute: s.address, role, as: 'サービスロール', evidence: s.address })),
  );
  const appRunner = resourcesOfType(index, 'aws_apprunner_service').flatMap((s) =>
    refsOfType(s.expressions.instance_configuration?.[0]?.instance_role_arn, index, 'aws_iam_role').map((role) => ({ compute: s.address, role, as: ROLE_ATTRIBUTES.instance_role_arn, evidence: s.address })),
  );
  const redshiftServerless = resourcesOfType(index, 'aws_redshiftserverless_workgroup').flatMap((w) =>
    refsOfType(w.expressions.namespace_name, index, 'aws_redshiftserverless_namespace').flatMap((ns) =>
      refsOfType(index.get(ns).expressions.iam_roles, index, 'aws_iam_role').map((role) => ({ compute: w.address, role, as: ROLE_ATTRIBUTES.iam_roles, evidence: ns })),
    ),
  );
  const known = [...direct, ...ecs, ...ec2, ...emr, ...scheduler, ...appRunner, ...redshiftServerless];
  return [...known, ...nestedOf(new Set(known.map((b) => `${b.compute}|${b.role}`)))];
}

const isUnreadRef = (expr) => Boolean(expr?.unreadLocal);

function identityExpressions(r, index) {
  const own = Object.keys(ROLE_ATTRIBUTES).map((attr) => r.expressions[attr]);
  if (r.type === 'aws_ecs_service') {
    const defs = withManagedTwins(refsOfType(r.expressions.task_definition, index, 'aws_ecs_task_definition'), index).map((td) => index.get(td).expressions);
    return [...own, r.expressions.task_definition, ...defs.flatMap((def) => [def.task_role_arn, def.execution_role_arn])];
  }
  if (r.type === 'aws_instance') return [...own, r.expressions.iam_instance_profile];
  return own;
}

export function unreadIdentities(index, bindings) {
  const bound = new Set(bindings.map((b) => b.compute));
  return [...index.values()].filter(isNodeResource).filter((r) => !bound.has(r.address) && identityExpressions(r, index).some(isUnreadRef)).map((r) => r.address);
}

const UNREAD_POLICY = '未確定のポリシー';
const managedEvidence = (customer) => (customer ? '顧客管理ポリシー' : 'AWS 管理ポリシー');

function policiesOfArn(att, index, ctx) {
  const custom = refsOfType(att.expressions.policy_arn, index, 'aws_iam_policy').map((p) => ({
    statements: statementsOf(index.get(p), 'policy', ctx),
    denies: denyStatementsOf(index.get(p), 'policy', ctx),
    evidence: { text: 'アタッチしたポリシー', address: p },
  }));
  const managedByData = custom.length ? [] : refsOf(att.expressions.policy_arn, index).map((d) => index.get(d)).filter((d) => d.mode === 'data');
  const managedArn = valueAt(att, 'policy_arn');
  const named = [
    ...managedByData.map((d) => managedPolicyOf(d.values.arn) ?? (d.values.name ? { managed: d.values.name, customer: false } : null)),
    ...(managedArn !== UNKNOWN ? [managedPolicyOf(managedArn)] : []),
  ].filter((p) => p && !(p.customer && custom.length));
  const unread = custom.length || named.length ? [] : [{ managed: UNREAD_POLICY, customer: true }];
  return [...custom, ...[...named, ...unread].map((p) => ({ ...p, evidence: { text: managedEvidence(p.customer), address: att.address } }))];
}

function policiesOfIdentity(identity, kind, index, ctx) {
  const attachedTo = (type, attr) => resourcesOfType(index, type).filter((x) => refsOfType(x.expressions[attr], index, identity.type).includes(identity.address));
  const inline = attachedTo(`aws_iam_${kind}_policy`, kind).map((rp) => ({ statements: statementsOf(rp, 'policy', ctx), denies: denyStatementsOf(rp, 'policy', ctx), evidence: { text: 'インラインポリシー', address: rp.address } }));
  const attached = [...attachedTo(`aws_iam_${kind}_policy_attachment`, kind), ...attachedTo('aws_iam_policy_attachment', `${kind}s`)].flatMap((att) => policiesOfArn(att, index, ctx));
  const roleInline = { statements: inlinePoliciesOf(identity, ctx), denies: inlineDenyStatementsOf(identity, ctx), evidence: { text: 'ロールの inline_policy', address: identity.address } };
  const roleManaged = blocksOf(identity.values.managed_policy_arns).map(managedPolicyOf).filter(Boolean).map((p) => ({ ...p, evidence: { text: 'managed_policy_arns', address: identity.address } }));
  const ownerless = [[`aws_iam_${kind}_policy`, kind], [`aws_iam_${kind}_policy_attachment`, kind], ['aws_iam_policy_attachment', `${kind}s`]].flatMap(([type, attr]) => resourcesOfType(index, type).filter((x) => unreadText(x, attr, index)));
  const unattached = ownerless.map((x) => ({ managed: UNREAD_POLICY, customer: true, estimated: true, evidence: { text: '付け先の読めないポリシー', address: x.address } }));
  return [...inline, ...attached, roleInline, ...roleManaged, ...unattached];
}

const IDENTITY_KINDS = ['role', 'user', 'group'];

export function rolePermissions(index, ctx = policyContext(index)) {
  const identities = IDENTITY_KINDS.flatMap((kind) => resourcesOfType(index, `aws_iam_${kind}`).map((role) => [role, kind]));
  return identities.flatMap(([role, kind]) =>
    policiesOfIdentity(role, kind, index, ctx).flatMap((p) => {
      if (p.managed) return [{ role: role.address, target: PRESET.of(p.managed), actions: [], managed: p.managed, customer: p.customer, estimated: p.estimated, evidence: [p.evidence] }];
      return p.statements.flatMap((st) => {
        const evidence = [p.evidence, ...(st.source !== p.evidence.address ? [{ text: 'ポリシーの中身', address: st.source }] : [])];
        const excepted = exceptedTargets(st, ctx);
        const targetsUnread = st.targetsUnread && !st.wildcard && excepted.length === 0;
        const external = st.external.map((value) => EXTERNAL.of(maskText(value, ctx.secrets)));
        const targets = [...st.resources, ...external, ...(st.wildcard || targetsUnread || excepted.length ? [ANY_TARGET] : [])];
        return targets.map((target) => ({ role: role.address, target, actions: st.actions, patterned: st.patterned, targetsUnread: targetsUnread && target === ANY_TARGET, excludedTargets: excepted, excludedActions: st.notActions, evidence, estimated: st.estimated && !st.certainTargets.includes(target) }));
      });
    }),
  );
}

const exceptedTargets = (st, ctx) => st.notResources.map(({ value, targets }) => ({ value: maskText(value, ctx.secrets), targets }));

function denyOf(st, ctx) {
  const excludedTargets = exceptedTargets(st, ctx);
  const external = st.external.map((value) => EXTERNAL.of(maskText(value, ctx.secrets)));
  const targets = [...st.resources, ...external, ...(st.wildcard || excludedTargets.length || st.targetsUnread ? [ANY_TARGET] : [])];
  return targets.map((target) => ({ target, detail: denyDetail(st, excludedTargets) }));
}

const denyDetail = (st, excludedTargets) => ({ actions: st.actions, excludedActions: st.notActions, excludedTargets, conditional: st.conditional, ...(st.denyUnread ? { unread: true } : {}) });

export function groupsOfIdentity(index) {
  const pairs = [
    ...resourcesOfType(index, 'aws_iam_group_membership').flatMap((m) => refsOfType(m.expressions.group, index, 'aws_iam_group').flatMap((group) => refsOfType(m.expressions.users, index, 'aws_iam_user').map((user) => [user, group]))),
    ...resourcesOfType(index, 'aws_iam_user_group_membership').flatMap((m) => refsOfType(m.expressions.user, index, 'aws_iam_user').flatMap((user) => refsOfType(m.expressions.groups, index, 'aws_iam_group').map((group) => [user, group]))),
  ];
  const groups = Map.groupBy(pairs, ([user]) => user);
  return (identity) => (groups.get(identity) ?? []).map(([, group]) => group);
}

export function roleDenies(index, ctx = policyContext(index)) {
  const identities = IDENTITY_KINDS.flatMap((kind) => resourcesOfType(index, `aws_iam_${kind}`).map((role) => [role, kind]));
  return identities.flatMap(([role, kind]) =>
    policiesOfIdentity(role, kind, index, ctx).flatMap((p) => (p.denies ?? []).flatMap((st) => denyOf(st, ctx).map((d) => ({ ...d, role: role.address, evidence: [p.evidence] })))),
  );
}

export function resourceDenies(index, ctx = policyContext(index)) {
  const attached = ATTACHED_POLICIES.flatMap(([type, ownerAttr, ownerType]) => resourcesOfType(index, type).map((p) => [p, refsOfType(p.expressions[ownerAttr], index, ownerType)[0]]));
  const own = OWN_POLICIES.flatMap((type) => resourcesOfType(index, type)).filter((r) => r.expressions.policy !== undefined).map((r) => [r, r.address]);
  return [...attached, ...own].flatMap(([p, owner]) => (owner ? denyStatementsOf(p, 'policy', ctx) : [])
    .map((st) => ({ owner, detail: { ...denyDetail(st, exceptedTargets(st, ctx)), ...(st.principals.includes('*') ? {} : { partial: true }) }, evidence: [{ text: 'リソースベースポリシー', address: p.address }] })));
}

export function externalTargets(role, index, ctx) {
  ctx.externalTargets ??= Map.groupBy(rolePermissions(index, ctx).filter((p) => EXTERNAL.matches(p.target)), (p) => p.role);
  return [...new Set((ctx.externalTargets.get(role.address) ?? []).map((p) => EXTERNAL.valueOf(p.target)))];
}

export const ATTACHED_POLICIES = Object.freeze([
  ['aws_sqs_queue_policy', 'queue_url', 'aws_sqs_queue'],
  ['aws_sns_topic_policy', 'arn', 'aws_sns_topic'],
  ['aws_s3_bucket_policy', 'bucket', 'aws_s3_bucket'],
  ['aws_kms_key_policy', 'key_id', 'aws_kms_key'],
  ['aws_secretsmanager_secret_policy', 'secret_arn', 'aws_secretsmanager_secret'],
  ['aws_ecr_repository_policy', 'repository', 'aws_ecr_repository'],
]);

const OWN_POLICIES = Object.freeze(['aws_sqs_queue', 'aws_sns_topic', 'aws_s3_bucket', 'aws_kms_key', 'aws_secretsmanager_secret']);

export function resourcePolicies(index, ctx = policyContext(index)) {
  const lambdaPermissions = resourcesOfType(index, 'aws_lambda_permission').flatMap((perm) => {
    const owner = refsOfType(perm.expressions.function_name, index, 'aws_lambda_function')[0];
    if (!owner) return [];
    const sourceArn = valueAt(perm, 'source_arn');
    const callers = [
      ...refsOf(perm.expressions.source_arn, index).filter((a) => isNodeResource(index.get(a))),
      ...(typeof sourceArn === 'string' ? resourcesForArn(sourceArn, ctx.candidates) : []),
    ];
    const principalsUnread = valueAt(perm, 'principal') === UNKNOWN && !refsOf(perm.expressions.principal, index).length;
    return [{ owner, callers: [...new Set(callers)], actions: [perm.values.action ?? 'lambda:InvokeFunction'], principals: [perm.values.principal].filter(Boolean), principalsUnread, evidence: [{ text: 'Lambda の実行許可', address: perm.address }] }];
  });
  const attached = ATTACHED_POLICIES.flatMap(([type, ownerAttr, ownerType]) => resourcesOfType(index, type).map((p) => [p, refsOfType(p.expressions[ownerAttr], index, ownerType)[0]]));
  const own = OWN_POLICIES.flatMap((type) => resourcesOfType(index, type)).filter((r) => r.expressions.policy !== undefined).map((r) => [r, r.address]);
  const policyResources = [...attached, ...own].flatMap(([p, owner]) => {
    if (!owner) return [];
    return statementsOf(p, 'policy', ctx).map((st) => {
      const assumed = st.estimated && !st.sourceArns.length ? st.resources.filter((a) => a !== owner) : [];
      return {
        owner,
        callers: st.sourceArns.length ? st.sourceArns : assumed,
        estimated: assumed.length > 0,
        actions: st.actions,
        principals: [...st.principals, ...st.trustees],
        principalsUnread: st.principalsUnread,
        conditional: st.conditional,
        fromSource: st.estimated,
        evidence: [{ text: 'リソースベースポリシー', address: p.address }, ...(st.source !== p.address ? [{ text: 'ポリシーの中身', address: st.source }] : [])],
      };
    });
  });
  return [...lambdaPermissions, ...policyResources];
}

export function trustedBy(role, index, ctx = policyContext(index)) {
  return [...new Set(statementsOf(role, 'assume_role_policy', ctx).flatMap((st) => [...st.principals, ...st.trustees]))];
}
