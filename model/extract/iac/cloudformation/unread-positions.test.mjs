// CloudFormation のテンプレートの全位置を、読めない値に 1 つずつ変える機械的な試験。入力は既存の fixture（手書きのテンプレート）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { mergeStacks } from '../load.mjs';
import { checkAll, positions, setAt, valueOf } from '../unread-invariant.mjs';
import { buildStacks } from './stacks.mjs';
import { parseTemplate } from './template.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../fixtures/cloudformation/${name}`, import.meta.url));

/** 判定に使えない値を返すパラメータと条件を足したテンプレート */
function prepared(name) {
  const parsed = parseTemplate(readFileSync(fixture(name), 'utf8'));
  const template = { ...parsed.template, Parameters: { ...parsed.template.Parameters, Unread: { Type: 'String' } }, Conditions: { ...parsed.template.Conditions, Open: { 'Fn::Equals': [{ Ref: 'Unread' }, 'x'] } } };
  return { ...parsed, template };
}

/** コード片の処理はこの試験の対象ではなく時間がかかるので、渡さない */
function factsOf(name, parsed) {
  const { stacks, unread } = buildStacks([{ name: 'stack', file: fixture(name), parsed: { ...parsed, sources: {} } }]);
  const { plan, sources, ...scanned } = mergeStacks(stacks);
  return extractFacts(plan, sources, { ...scanned, unreadModules: [...(scanned.unreadModules ?? []), ...unread] });
}

const isIntrinsic = (node) => {
  const keys = Object.keys(node);
  return keys.length === 1 && (keys[0] === 'Ref' || keys[0].startsWith('Fn::'));
};

const REPLACEMENTS = Object.freeze({
  未確定: () => ({ Ref: 'Unread' }),
  条件で無し: (value) => ({ 'Fn::If': ['Open', value, { Ref: 'AWS::NoValue' }] }),
  条件で有り: (value) => ({ 'Fn::If': ['Open', { Ref: 'AWS::NoValue' }, value] }),
});

function* everyPosition(name, parsed, kind) {
  for (const [id, resource] of Object.entries(parsed.template.Resources)) {
    for (const path of positions(resource.Properties, isIntrinsic)) {
      const full = ['Resources', id, 'Properties', ...path];
      yield {
        label: `${kind} ${id}.${path.join('.')}`,
        extract() {
          const template = structuredClone(parsed.template);
          setAt(template, full, REPLACEMENTS[kind](valueOf(template, full)));
          return factsOf(name, { ...parsed, template });
        },
      };
    }
  }
}

function* everyResource(name, parsed) {
  for (const id of Object.keys(parsed.template.Resources)) {
    yield {
      label: `読めない条件 ${id}`,
      extract() {
        const template = structuredClone(parsed.template);
        template.Resources[id].Condition = 'Open';
        return factsOf(name, { ...parsed, template });
      },
    };
  }
}

// sam-domain.yaml は Domain のある SAM のテンプレート（手書き）
for (const [name, minimum] of [['base.yaml', 100], ['services/template.yaml', 100], ['../review/fix5-rest/sam-domain.yaml', 40]]) {
  const parsed = prepared(name);
  const base = factsOf(name, parsed);
  for (const kind of Object.keys(REPLACEMENTS)) {
    test(`${name} の全位置を「${kind}」に変えても、落ちず、弱まらない`, () => {
      const { count, problems } = checkAll(base, everyPosition(name, parsed, kind));
      assert.ok(count > minimum);
      assert.deepEqual(problems, []);
    });
  }
  test(`${name} のどのリソースに読めない条件を付けても、落ちず、弱まらない`, () => {
    assert.deepEqual(checkAll(base, everyResource(name, parsed)).problems, []);
  });
}
