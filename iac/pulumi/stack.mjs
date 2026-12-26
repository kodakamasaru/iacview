import { SENSITIVE } from '../../model/extract/secrets/sensitive.mjs';
import { toPlan } from '../intermediate.mjs';
import { expressionsOf, constantExpressions } from './expressions.mjs';
import { translationOf, translationOfPackage } from './translate.mjs';
import { plainValue, splitUnknown, toAttributes, UNKNOWN } from './values.mjs';

const PROVIDER_TYPE = /^pulumi:providers:(.+)$/;
const DEFAULT_PROVIDER = /^default(_|$)/;
const PROVIDER_META = new Set(['version', 'pluginDownloadURL']);

const logicalNameOf = (urn) => urn.split('::').slice(3).join('::');
const providerTypeOf = (urn) => urn.split('::')[2]?.split('$').at(-1).match(PROVIDER_TYPE)?.[1];

const isResource = (r) => r.custom === true && !r.type.startsWith('pulumi:');

const safeName = (name) => name.replace(/[^\w-]/g, '_');

const parentNameOf = (r) => (r.parent && !r.parent.includes('::pulumi:pulumi:Stack::') ? logicalNameOf(r.parent) : '');

function assignNames(records) {
  const typeOf = (r) => translationOf(r.type).type(r.type);
  const byPlainName = Map.groupBy(records, (r) => `${typeOf(r)}.${safeName(logicalNameOf(r.urn))}`);
  const named = records.map((r) => {
    const safe = safeName(logicalNameOf(r.urn));
    const parent = safeName(parentNameOf(r));
    return { r, type: typeOf(r), base: parent && byPlainName.get(`${typeOf(r)}.${safe}`).length > 1 ? `${parent}-${safe}` : safe };
  });
  const groups = Map.groupBy(named, ({ type, base }) => `${type}.${base}`);
  return new Map(
    named.map(({ r, type, base }) => {
      const same = groups.get(`${type}.${base}`).map((x) => x.r.urn).toSorted();
      const name = same.length === 1 || same[0] === r.urn ? base : `${base}_${same.indexOf(r.urn) + 1}`;
      return [r.urn, { type, name, address: `${r.external ? 'data.' : ''}${type}.${name}` }];
    }),
  );
}

const isReadable = (v) => v != null && v !== UNKNOWN && v !== SENSITIVE;

function mergedValues({ stale = {}, inputs, outputs = {} }) {
  const missing = (v) => v == null || v === UNKNOWN;
  const merged = { ...stale, ...inputs, ...outputs };
  const revealed = Object.keys(merged).filter((k) => merged[k] === SENSITIVE && isReadable(inputs[k]));
  const values = Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, (missing(v) || revealed.includes(k)) && inputs[k] != null ? inputs[k] : v]));
  return { values, sensitive: revealed.length ? Object.fromEntries(revealed.map((k) => [k, true])) : null };
}

function parseConfigValue(value) {
  if (typeof value !== 'string' || !/^(\[|\{|true$|false$)/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function providerConfigs(records) {
  return records.flatMap((r) => {
    const pkg = r.type.match(PROVIDER_TYPE)?.[1];
    if (!pkg) return [];
    const translation = translationOfPackage(pkg);
    const inputs = Object.fromEntries(
      Object.entries(plainValue(r.inputs ?? {}))
        .filter(([k]) => !PROVIDER_META.has(k))
        .map(([k, v]) => [k, translation.isSecretConfig(k) ? SENSITIVE : parseConfigValue(v)]),
    );
    const logical = logicalNameOf(r.urn);
    const alias = DEFAULT_PROVIDER.test(logical) ? undefined : logical;
    const key = alias ? `${translation.provider}.${alias}` : translation.provider;
    return [{ urn: r.urn, key, config: { name: translation.provider, ...(alias ? { alias } : {}), expressions: constantExpressions(toAttributes(inputs, translation, 'provider')) } }];
  });
}

function providerKeyOf(ref, keys) {
  if (!ref) return undefined;
  const urn = ref.slice(0, ref.lastIndexOf('::'));
  const pkg = providerTypeOf(urn);
  return keys.get(urn) ?? (pkg ? translationOfPackage(pkg).provider : undefined);
}

function dependencyTargets(record, translation, type, seen) {
  const entries = Object.entries(record.propertyDependencies ?? {}).map(([prop, urns]) => [
    translation.attr(type, prop, prop),
    urns.map((urn) => seen.get(urn)).filter(Boolean),
  ]);
  return Object.fromEntries(entries.filter(([, targets]) => targets.length));
}

export function recordsToPlan(records, meta) {
  const resources = records.filter(isResource);
  const names = assignNames(resources);
  const providers = providerConfigs(records);
  const providerKeys = new Map(providers.map((p) => [p.urn, p.key]));

  const converted = resources.map((record) => {
    const translation = translationOf(record.type);
    const { type, name, address } = names.get(record.urn);
    const toTf = (props) => toAttributes(plainValue(props ?? {}), translation, type);
    const inputs = toTf(record.inputs);
    const { values: merged, sensitive } = mergedValues({ stale: toTf(record.stale), inputs, outputs: toTf(record.outputs) });
    const { known, unknown } = splitUnknown(merged);
    return { record, translation, type, name, address, inputs, values: known, unknown, sensitive };
  });

  const seen = new Map(converted.map((c) => [c.record.urn, { address: c.address, values: c.values }]));
  return toPlan({
    resources: converted.map(({ record, translation, type, name, inputs, values, unknown, sensitive }) => ({
      type,
      name,
      label: logicalNameOf(record.urn),
      mode: record.external ? 'data' : 'managed',
      providerKey: providerKeyOf(record.provider, providerKeys),
      values,
      unknown,
      ...(sensitive ? { sensitive } : {}),
      expressions: expressionsOf(inputs, dependencyTargets(record, translation, type, seen)),
    })),
    generatedFrom: meta.generatedFrom,
    version: meta.version,
    providers: Object.fromEntries(providers.map((p) => [p.key, p.config])),
  });
}
