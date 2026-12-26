import { readFileSync } from 'node:fs';

const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, '');

const parseToken = (token) => {
  const [pkg, moduleAndFile = '', name = ''] = token.split(':');
  return { pkg, module: moduleAndFile.split('/')[0], name };
};

function bridged(pkg) {
  const table = JSON.parse(readFileSync(new URL(`./tables/${pkg}.json`, import.meta.url), 'utf8'));
  const maps = new Set(table.maps);
  const secretConfig = new Set(table.secretConfig);
  return Object.freeze({
    provider: table.prefix.replace(/_$/, ''),
    type(token) {
      const { module, name } = parseToken(token);
      return table.types[token] ?? `${table.modules[module] ?? `${table.prefix}${snake(module)}_`}${snake(name)}`;
    },
    attr: (type, path, name) => table.overrides[type]?.[path] ?? table.names[name] ?? snake(name),
    isMap: (type, path, name) => table.mapOverrides[type]?.[path] ?? maps.has(name),
    isSecretConfig: (name) => secretConfig.has(name),
  });
}

const TRANSLATIONS = Object.freeze({ aws: bridged('aws'), gcp: bridged('gcp'), azure: bridged('azure') });

const unread = (pkg) =>
  Object.freeze({
    provider: pkg,
    type(token) {
      const { module, name } = parseToken(token);
      return [pkg, snake(module), snake(name)].filter(Boolean).join('_').replace(/[^\w-]/g, '_');
    },
    attr: (_type, _path, name) => snake(name),
    isMap: () => true,
    isSecretConfig: () => false,
  });

export const translationOf = (token) => {
  const { pkg } = parseToken(token);
  return Object.hasOwn(TRANSLATIONS, pkg) ? TRANSLATIONS[pkg] : unread(pkg);
};

export const translationOfPackage = (pkg) => (Object.hasOwn(TRANSLATIONS, pkg) ? TRANSLATIONS[pkg] : unread(pkg));
