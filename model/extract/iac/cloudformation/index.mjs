// 入口（CloudFormation）: テンプレート（JSON / YAML）、SAM、cdk.out、ディレクトリを中間形にする。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { buildStacks } from './stacks.mjs';
import { isTemplate, parseTemplate } from './template.mjs';

const MANIFEST = 'manifest.json';
const SERVERLESS_TEMPLATE = '.serverless/cloudformation-template-update-stack.json';
const SERVERLESS_STATE = '.serverless/serverless-state.json';
const TEMPLATE_EXTENSIONS = new Set(['.json', '.yaml', '.yml', '.template']);

const readTemplate = (file) => parseTemplate(readFileSync(file, 'utf8'));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const stackNameOf = (file) => basename(file).replace(/\.template\.(json|ya?ml)$|\.(json|ya?ml|template)$/, '');

/** aws://<アカウント>/<リージョン> のうち、指定されたもの */
function environmentOf(text) {
  const [, account, region] = String(text ?? '').match(/^aws:\/\/([^/]+)\/(.+)$/) ?? [];
  return { account: /^\d{12}$/.test(account ?? '') ? account : undefined, region: region && region !== 'unknown-region' ? region : undefined };
}

/** cdk.out の全スタック。ステージは入れ子のクラウドアセンブリ */
function assemblyInputs(dir) {
  const manifest = readJson(join(dir, MANIFEST));
  return Object.entries(manifest.artifacts ?? {}).flatMap(([id, artifact]) => {
    if (artifact.type === 'cdk:cloud-assembly') return assemblyInputs(join(dir, artifact.properties.directoryName));
    if (artifact.type !== 'aws:cloudformation:stack') return [];
    const file = join(dir, artifact.properties.templateFile);
    return [{ name: artifact.displayName ?? id, file, parsed: readTemplate(file), stackName: artifact.properties.stackName ?? id, version: `cdk ${manifest.version}`, ...environmentOf(artifact.environment) }];
  });
}

/** ディレクトリの直下のテンプレート。ほかのテンプレートがネストして読むものは除く */
function directoryInputs(dir) {
  const templates = readdirSync(dir)
    .filter((name) => TEMPLATE_EXTENSIONS.has(extname(name)) && statSync(join(dir, name)).isFile())
    .map((name) => ({ name: stackNameOf(name), file: join(dir, name), parsed: readTemplate(join(dir, name)) }))
    .filter(({ parsed }) => isTemplate(parsed?.template));
  const nested = new Set(templates.flatMap(({ parsed }) => Object.values(parsed.template.Resources ?? {}).map((r) => r.Metadata?.['aws:asset:path'] ?? r.Properties?.TemplateURL ?? r.Properties?.Location)).filter((u) => typeof u === 'string').map((u) => basename(u)));
  return templates.filter(({ file }) => !nested.has(basename(file)));
}

/** Serverless Framework のプロジェクト。リージョンはテンプレートに無く、状態のファイルにある */
function serverlessInput(dir) {
  const state = join(dir, SERVERLESS_STATE);
  const region = existsSync(state) ? readJson(state).service?.provider?.region : undefined;
  return { name: basename(dir), file: join(dir, SERVERLESS_TEMPLATE), parsed: readTemplate(join(dir, SERVERLESS_TEMPLATE)), region };
}

function inputsOf(path, isDirectory, text) {
  if (basename(path) === MANIFEST) return assemblyInputs(dirname(path));
  if (!isDirectory) return [{ name: stackNameOf(path), file: path, parsed: parseTemplate(text) }];
  if (existsSync(join(path, MANIFEST))) return assemblyInputs(path);
  if (existsSync(join(path, SERVERLESS_TEMPLATE))) return [serverlessInput(path)];
  return directoryInputs(path);
}

function detectDirectory(path) {
  if (existsSync(join(path, MANIFEST))) return Boolean(readJson(join(path, MANIFEST)).artifacts);
  return existsSync(join(path, SERVERLESS_TEMPLATE)) || directoryInputs(path).length > 0;
}

export const cloudformation = Object.freeze({
  id: 'cloudformation',
  detect({ path, text, doc, isDirectory }) {
    if (isDirectory) return detectDirectory(path);
    if (basename(path) === MANIFEST && doc?.artifacts) return true;
    return isTemplate(doc ?? parseTemplate(text)?.template);
  },
  read: ({ path, text, isDirectory }) => buildStacks(inputsOf(path, isDirectory, text)),
});
