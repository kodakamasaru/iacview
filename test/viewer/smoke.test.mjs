import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openViewer, renderedBoxes } from '../support/viewer.mjs';
import { factsOfPath, modelOf } from '../support/input.mjs';

after(closeBrowser);

test('plan から作った図が、エラーなく描かれる', async () => {
  const model = modelOf(factsOfPath(new URL('../fixtures/style/base/plan.json', import.meta.url).pathname));
  const viewer = await openViewer(model, { hash: 'view=unified' });
  const boxes = await renderedBoxes(viewer.page);
  assert.ok(Object.keys(boxes).length > 0);
  assert.deepEqual(viewer.errors, []);
  await viewer.close();
});
