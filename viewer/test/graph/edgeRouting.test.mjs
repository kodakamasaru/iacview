import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, openViewer, press } from '../../../test/support/screens/viewer.mjs';
import { factsOfPath, modelOf } from '../../../test/support/inputs/input.mjs';

after(closeBrowser);

const INFRA = new URL('../../../infra/', import.meta.url).pathname;
let viewer;

before(async () => {
  viewer = await openViewer(modelOf(factsOfPath(`${INFRA}plan.json`, INFRA)), { hash: 'view=unified', width: 2400, height: 1400 });
  await press(viewer.page, ']');
  await press(viewer.page, 'Shift+Digit3');
});

after(() => viewer.close());

const routes = (page) =>
  page.evaluate(() => {
    const { cy } = window.__iacview;
    const leaves = cy.nodes().filter((n) => !n.isParent() && n.visible());
    const icons = Object.fromEntries(leaves.map((n) => [n.id(), n.renderedBoundingBox({ includeLabels: false })]));
    const along = (a, c, b) =>
      Array.from({ length: 49 }, (_, i) => {
        const t = i / 48;
        const u = 1 - t;
        return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
      });
    return cy
      .edges()
      .filter((e) => e.visible())
      .map((e) => {
        const a = e.renderedSourceEndpoint();
        const b = e.renderedTargetEndpoint();
        const [c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }] = e.hasClass('curved') ? e.renderedControlPoints() : [];
        const straight = along(a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b);
        const drawn = along(a, c, b);
        const ends = [e.source().id(), e.target().id()];
        const hits = (points) =>
          Object.entries(icons)
            .filter(([id]) => !ends.includes(id))
            .filter(([, box]) => points.slice(2, -2).some((p) => p.x > box.x1 && p.x < box.x2 && p.y > box.y1 && p.y < box.y2))
            .map(([id]) => id);
        return { id: e.id(), ends, curved: e.hasClass('curved'), mid: e.renderedMidpoint(), straightHits: hits(straight), drawnHits: hits(drawn) };
      });
  });

test('ほかのノードのアイコンの上を通る線だけを曲げ、曲げた線はアイコンを避けて描く', async () => {
  const edges = await routes(viewer.page);
  const blocked = edges.filter((e) => e.straightHits.length > 0);
  assert.ok(blocked.length > 0, '真っすぐ引くとアイコンに重なる線がある');
  assert.deepEqual(blocked.filter((e) => !e.curved).map((e) => e.id), []);
  assert.deepEqual(edges.filter((e) => e.drawnHits.length > 0).map((e) => [e.id, e.drawnHits]), []);
  const free = edges.filter((e) => e.straightHits.length === 0 && !edges.some((o) => o !== e && o.ends.toSorted().join() === e.ends.toSorted().join()));
  assert.ok(free.length > 0 && free.every((e) => !e.curved), '何にも重ならない線は真っすぐ');
});

test('同じ両端を結ぶ線が重なるときは、別々の曲がり方で描く', async () => {
  const edges = await routes(viewer.page);
  const pairs = [...Map.groupBy(edges, (e) => e.ends.toSorted().join()).values()].filter((list) => list.length > 1);
  assert.ok(pairs.length > 0);
  pairs.forEach(([a, b]) => assert.ok(Math.hypot(a.mid.x - b.mid.x, a.mid.y - b.mid.y) > 8, `${a.id} と ${b.id} が重なる`));
});
