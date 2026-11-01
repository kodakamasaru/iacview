// 入口（Pulumi）: 種類と属性の名前を Terraform の語彙にする。
// pulumi-aws、pulumi-gcp、pulumi-azure は Terraform プロバイダから生成されているので、表（tables/）で 1 対 1 に決まる。
// 表は scripts/pulumi-tables.mjs が生成する。
//
// パッケージの変換の形:
//   type(token)                   Terraform の種類。表に無ければ規則から作る
//   attr(type, path, name)        属性の名前。path はトップからの Pulumi の名前を . でつないだもの
//   isMap(type, path, name)       キーが利用者の決めた名前（tags など）か。それ以外のオブジェクトはブロック
//   isSecretConfig(name)          プロバイダの設定のうち、秘密の項目か
//
// aws-native:*（CloudFormation 由来）と azure-native:*（ARM 由来）は Terraform と 1 対 1 ではなく、まだ変換が無い。
// 図には出ず、未対応の件数として残る。表ができたら TRANSLATIONS に足せば、ほかは変えずに済む。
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

// 変換が無いパッケージ。頭のパッケージ名で未対応の件数に数える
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

/** リソースの種類のトークン（aws:s3/bucket:Bucket）から、パッケージの変換を選ぶ */
export const translationOf = (token) => {
  const { pkg } = parseToken(token);
  return Object.hasOwn(TRANSLATIONS, pkg) ? TRANSLATIONS[pkg] : unread(pkg);
};

/** パッケージ名から選ぶ（pulumi:providers:aws の aws） */
export const translationOfPackage = (pkg) => (Object.hasOwn(TRANSLATIONS, pkg) ? TRANSLATIONS[pkg] : unread(pkg));
