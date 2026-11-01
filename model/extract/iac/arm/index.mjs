// 入口（ARM / Bicep）: ARM テンプレートを中間形にする。.bicep は bicep build の出力を読む。
// plan を読むのと同じで、ツールは実行しない。build には CLI と、レジストリの module の解決が要る。
import { toPlan } from '../intermediate.mjs';
import { toResources } from './resources.mjs';
import { readTemplate } from './template.mjs';

const TEMPLATE_SCHEMA = /deploymentTemplate\.json#?$/i;
const BICEP_FILE = /\.bicep(param)?$/i;

const versionOf = (doc) => (doc.metadata?._generator ? `${doc.metadata._generator.name} ${doc.metadata._generator.version}` : doc.contentVersion);

export const arm = Object.freeze({
  id: 'arm',
  detect: ({ path, doc }) => BICEP_FILE.test(path) || TEMPLATE_SCHEMA.test(String(doc?.$schema ?? '')),
  read({ path, doc }) {
    if (BICEP_FILE.test(path)) throw new Error(`${path}: bicep build の出力の JSON が必要（bicep build ${path} --outfile main.json）`);
    const { instances, notes } = readTemplate(doc);
    return { plan: toPlan({ resources: toResources(instances), generatedFrom: 'arm template', version: versionOf(doc) }), sources: {}, unreadModules: notes };
  },
});
