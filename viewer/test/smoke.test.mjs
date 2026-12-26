import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openViewer, renderedBoxes } from '../../test/support/screens/viewer.mjs';
import { factsOfPath, modelOf } from '../../test/support/inputs/input.mjs';

after(closeBrowser);

test('plan から作った図が、エラーなく描かれる', async () => {
  const model = modelOf(factsOfPath(new URL('../../test/fixtures/style/base/plan.json', import.meta.url).pathname));
  const viewer = await openViewer(model, { hash: 'view=unified' });
  const boxes = await renderedBoxes(viewer.page);
  assert.ok(Object.keys(boxes).length > 0);
  assert.deepEqual(viewer.errors, []);
  await viewer.close();
});

test('ビューアは、どの書き方でも HTML の文字列を入れる口を実行時に止める', async () => {
  const model = modelOf(factsOfPath(new URL('../../test/fixtures/style/base/plan.json', import.meta.url).pathname));
  const viewer = await openViewer(model);
  const sinks = await viewer.page.evaluate(() => {
    const HTML = '<b>x</b>';
    const attempts = {
      innerHTML: () => {
        document.createElement('div').innerHTML = HTML;
      },
      'Object.assign outerHTML': () => Object.assign(document.body.appendChild(document.createElement('div')), { outerHTML: HTML }),
      insertAdjacentHTML: () => document.createElement('div').insertAdjacentHTML('beforeend', HTML),
      srcdoc: () => document.createElement('iframe').setAttribute('srcdoc', HTML),
      'document.write': () => document.write(HTML),
    };
    return Object.entries(attempts).map(([name, attempt]) => {
      try {
        attempt();
        return `${name}: allowed`;
      } catch {
        return `${name}: blocked`;
      }
    });
  });
  assert.deepEqual(sinks.filter((result) => result.endsWith('allowed')), []);
  await viewer.close();
});
