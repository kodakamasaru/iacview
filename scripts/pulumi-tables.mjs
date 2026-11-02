#!/usr/bin/env node
// Pulumi の種類と属性 → Terraform の種類と属性の表を生成する（model/extract/iac/pulumi/tables/）。
// pulumi-aws などは Terraform プロバイダから生成されているので、対応はプロバイダが持つ情報から決まる。
//
// 入力はワークツリーの外に取得する（ダウンロードしたものは置かない）。<dir> に次を置いて実行する:
//   pulumi package get-mapping terraform <pkg> -o <dir>/<pkg>-mapping.json    Terraform の種類、属性、改名
//   pulumi package get-schema <pkg> > <dir>/<pkg>-schema.json                 Pulumi の種類、属性、形
//   provider/cmd/pulumi-resource-<pkg>/bridge-metadata.json を <dir>/pulumi-<pkg>-bridge-metadata.json に   過去の名前
//
// 使い方: node scripts/pulumi-tables.mjs <dir>
//
// 表は規則から外れるものだけを持つ:
//   種類: モジュールごとの頭 + 種類名の snake_case（modules）。外れるものは types
//   属性: camelCase → snake_case。外れる名前は names（aws:ec2/routeTable の routes → route）
//         オブジェクトの値はブロック（1 要素の配列にする）。Terraform の map は maps（キーを変換しない）
//         リソースによって違うものは、そのパスだけ overrides / mapOverrides
//   プロバイダの設定: 秘密の項目は secretConfig
//   <種類>_legacy は Pulumi が古い名前を残すために作った種類で、Terraform には無い。本来の種類にそろえる
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const PACKAGES = Object.freeze([
  { pkg: 'aws', prefix: 'aws_' },
  { pkg: 'gcp', prefix: 'google_' },
  { pkg: 'azure', prefix: 'azurerm_' },
]);
const OUT_DIR = new URL('../model/extract/iac/pulumi/tables/', import.meta.url);

// Terraform のスキーマの type の値
const TF_LIST = 5;
const TF_MAP = 6;
const TF_SET = 7;

const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const collapse = (name) => name.replaceAll('_', '').toLowerCase();
const isList = (attr) => attr?.type === TF_LIST || attr?.type === TF_SET;
const nameOfToken = (token) => token.split(':')[2];
const moduleOfToken = (token) => token.split(':')[1].split('/')[0];

/** Terraform の単数形から、Pulumi が付けうる複数形 */
const plurals = (name) => [`${name}s`, `${name}es`, name.replace(/y$/, 'ies'), name.replace(/(.*)_(.*)/, '$1s_$2'), name.replace(/ex$/, 'ices'), name.replace(/is$/, 'es'), name.replace(/f$/, 'ves')];

/** Terraform の種類。Pulumi だけにある <種類>_legacy は本来の種類にする */
const terraformType = (tf, mapping) => {
  const base = tf.replace(/_legacy$/, '');
  return mapping.resources[base] ? base : tf;
};

/** Pulumi の属性に対応する Terraform の属性。明示の改名 → そのまま → 複数形 → 区切りの違い（address1 と address_1）の順 */
function terraformAttr(pulumiName, level, fields) {
  const renamed = Object.keys(fields ?? {}).find((k) => fields[k]?.name === pulumiName);
  if (renamed) return renamed;
  const name = snake(pulumiName);
  if (level[name]) return name;
  const keys = Object.keys(level);
  return keys.find((k) => isList(level[k]) && plurals(k).includes(name)) ?? keys.find((k) => collapse(k) === collapse(pulumiName));
}

/** Terraform のスキーマと Pulumi のスキーマを並べてたどり、属性ごとの行を集める */
function attrRows(schema, type, level, fields, props, path = '') {
  const typeProps = (ref) => schema.types[decodeURIComponent(ref.replace('#/types/', ''))]?.properties ?? {};
  return Object.entries(props).flatMap(([name, prop]) => {
    const tf = name.startsWith('__') ? undefined : terraformAttr(name, level, fields);
    if (!tf) return [];
    const isArray = prop.type === 'array';
    const row = { type, path: `${path}${name}`, name, tf, map: level[tf]?.type === TF_MAP };
    const nested = level[tf]?.element?.resource;
    const ref = isArray ? prop.items?.$ref : prop.$ref;
    return [row, ...(nested && ref ? attrRows(schema, type, nested, fields?.[tf]?.element?.fields, typeProps(ref), `${row.path}.`) : [])];
  });
}

/** 値ごとの件数の多いもの */
const mostCommon = (values) => [...Map.groupBy(values, String).entries()].toSorted((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0][1][0];

/** 型ごとの行を、名前の既定値（多数派）と、それから外れるパスに分ける */
function attrTables(rows) {
  const groups = [...Map.groupBy(rows, (r) => r.name).entries()];
  const defaults = new Map(groups.map(([name, list]) => [name, { tf: mostCommon(list.map((r) => r.tf)), map: mostCommon(list.map((r) => r.map)) }]));
  const pick = (test, value) => Object.fromEntries(Object.entries(Object.groupBy(rows.filter(test), (r) => r.type)).toSorted(([a], [b]) => a.localeCompare(b)).map(([type, list]) => [type, Object.fromEntries(list.map((r) => [r.path, value(r)]))]));
  return {
    names: Object.fromEntries(groups.map(([name]) => [name, defaults.get(name).tf]).filter(([name, tf]) => tf !== snake(name)).toSorted(([a], [b]) => a.localeCompare(b))),
    maps: groups.map(([name]) => name).filter((name) => defaults.get(name).map).toSorted(),
    overrides: pick((r) => r.tf !== defaults.get(r.name).tf, (r) => r.tf),
    mapOverrides: pick((r) => r.map !== defaults.get(r.name).map, (r) => r.map),
  };
}

/** 種類の表。モジュールごとの頭は、規則で説明できる数が最も多いものにする */
function typeTables(mapping, schema, meta) {
  const rows = Object.entries(mapping.resources).map(([tf, { tok }]) => ({ tf, tok }));
  const prefixes = rows.flatMap(({ tf, tok }) => {
    const name = snake(nameOfToken(tok)).replace(/^_/, '');
    return tf.endsWith(`_${name}`) ? [{ module: moduleOfToken(tok), prefix: tf.slice(0, -name.length) }] : [];
  });
  const modules = Object.fromEntries([...Map.groupBy(prefixes, (p) => p.module).entries()].toSorted(([a], [b]) => a.localeCompare(b)).map(([module, list]) => [module, mostCommon(list.map((p) => p.prefix))]));
  const byRule = (tok) => `${modules[moduleOfToken(tok)]}${snake(nameOfToken(tok)).replace(/^_/, '')}`;
  const past = Object.entries(meta['auto-aliasing'].resources).flatMap(([tf, v]) => (v.past ?? []).map((p) => ({ tf: terraformType(tf, mapping), tok: p.name })));
  const tfOf = new Map(rows.map(({ tf, tok }) => [tok, terraformType(tf, mapping)]));
  const aliases = Object.entries(schema.resources).flatMap(([tok, r]) => (r.aliases ?? []).filter((a) => a.type && tfOf.has(tok)).map((a) => ({ tf: tfOf.get(tok), tok: a.type })));
  const named = rows.map(({ tf, tok }) => ({ tf: terraformType(tf, mapping), tok }));
  const types = [...named, ...past, ...aliases].filter(({ tf, tok }) => byRule(tok) !== tf).toSorted((a, b) => a.tok.localeCompare(b.tok));
  return { modules, types: Object.fromEntries(types.map(({ tf, tok }) => [tok, tf])) };
}

const readJson = (dir, file) => JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));

function generate(dir, { pkg, prefix }) {
  const mapping = readJson(dir, `${pkg}-mapping.json`);
  const schema = readJson(dir, `${pkg}-schema.json`);
  const meta = readJson(dir, `pulumi-${pkg}-bridge-metadata.json`);
  const resourceRows = Object.entries(mapping.resources).flatMap(([tf, { tok, fields }]) => {
    const r = schema.resources[tok];
    return attrRows(schema, terraformType(tf, mapping), mapping.provider.resources[tf] ?? {}, fields, { ...r.inputProperties, ...r.properties });
  });
  const configProps = schema.config?.variables ?? {};
  const configRows = attrRows(schema, 'provider', mapping.provider.schema ?? {}, mapping.config, configProps);
  const secretConfig = Object.entries(configProps).filter(([name, prop]) => prop.secret || mapping.config?.[snake(name)]?.secret).map(([name]) => name).toSorted();
  return { source: `pulumi-${pkg} ${schema.version}`, license: schema.license, prefix, secretConfig, ...typeTables(mapping, schema, meta), ...attrTables([...resourceRows, ...configRows]) };
}

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node scripts/pulumi-tables.mjs <dir>');
  process.exit(1);
}
mkdirSync(OUT_DIR, { recursive: true });
for (const entry of PACKAGES) {
  const table = generate(dir, entry);
  const text = `${JSON.stringify(table).replaceAll('},"', '},\n"').replaceAll('],"', '],\n"')}\n`;
  writeFileSync(new URL(`${entry.pkg}.json`, OUT_DIR), text);
  console.log(`${entry.pkg}: ${table.source} ${table.license} 種類の例外 ${Object.keys(table.types).length} / 名前 ${Object.keys(table.names).length} / map ${table.maps.length} / 個別 ${Object.keys(table.overrides).length}+${Object.keys(table.mapOverrides).length}（${text.length} 文字）`);
}
