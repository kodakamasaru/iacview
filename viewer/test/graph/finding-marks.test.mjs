import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openViewer } from '../../../test/support/screens/viewer.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';
import { factsOfPath, modelOf } from '../../../test/support/inputs/input.mjs';

after(closeBrowser);

const fixture = (path) => new URL(`../../../${path}`, import.meta.url).pathname;
const FIXTURES = ['clouds/aws/test/fixtures/fix4-policy/tf2/plan.json', 'clouds/azure/test/fixtures/plan.json', 'clouds/aws/test/fixtures/services/plan.json'];
const HASHES = ['view=index', 'view=unified', 'view=flow', 'view=deploy', 'view=permission&mode=table', 'view=permission&mode=graph'];
const MARKS = '.ov-mark, .finding-error, .finding-warning, .finding-unevaluated';

const markedOnPage = (page) =>
  page.evaluate((selector) => {
    const { cy } = window.__iacview;
    return { dom: document.querySelectorAll(selector).length, nodes: cy.nodes().filter((n) => n.data('errors') || n.data('warnings')).map((n) => n.id()) };
  }, MARKS);

for (const path of FIXTURES) {
  const facts = factsOfPath(fixture(path));
  const model = modelOf(facts);

  test(`指摘を渡さなければ、どの視点にも問題の印が出ない（表示器は自分で判定しない）: ${path}`, async () => {
    assert.ok(model.findings.length > 0);
    for (const hash of HASHES) {
      const viewer = await openViewer(deriveModel(facts, []), { hash });
      assert.deepEqual(await markedOnPage(viewer.page), { dom: 0, nodes: [] }, hash);
      await viewer.close();
    }
  });

  test(`架空の指摘を 1 件渡すと、その対象と、それを畳んだ枠にだけ印が付く: ${path}`, async () => {
    const { parents, nodes } = model.views.unified;
    const groups = new Set(Object.values(parents));
    const target = nodes.find((id) => !groups.has(id) && id !== 'internet');
    const fake = { rule: 'fake', severity: 'error', target, message: '架空' };
    const viewer = await openViewer({ ...model, findings: [fake] }, { hash: 'view=unified' });
    const ancestors = new Set();
    for (let cur = target; cur; cur = parents[cur]) ancestors.add(cur);
    const { nodes: marked } = await markedOnPage(viewer.page);
    assert.equal(marked.length, 1);
    assert.ok(ancestors.has(marked[0]), marked[0]);
    await viewer.close();
  });
}
