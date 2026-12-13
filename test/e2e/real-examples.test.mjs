import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeBrowser, openFile, press, settled } from '../support/viewer.mjs';
import { secretsOf } from '../support/plan-secrets.mjs';
import { REAL, drawHtml } from '../support/cli.mjs';

after(closeBrowser);

const COPY = '\u241f';

const stacks = readdirSync(REAL).flatMap((id) =>
  Object.entries(JSON.parse(readFileSync(join(REAL, id, 'expected.json'), 'utf8'))).map(([dir, expected]) => ({ id, dir: join(REAL, id, dir), name: `${id}/${dir}`, expected })),
);

const embeddedModel = (html) => html.match(/<script type="application\/json" id="infralens-model">([\s\S]*?)<\/script>/)[1];

async function show(page, hash, { expand = false } = {}) {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await settled(page);
  if (expand) await press(page, ']');
  return page.evaluate((copy) => {
    const real = (id) => id.split(copy)[0];
    const { cy } = window.__infralens;
    return {
      edges: cy.edges(':visible').map((e) => [real(e.source().id()), real(e.target().id())]),
      nodes: cy.nodes(':visible').map((n) => real(n.id())),
      inside: cy.nodes(':visible').filter((n) => n.parent().nonempty()).map((n) => [real(n.id()), real(n.parent().id())]),
    };
  }, COPY);
}

const merge = (drawings) => ({ edges: drawings.flatMap((d) => d.edges), nodes: drawings.flatMap((d) => d.nodes), inside: drawings.flatMap((d) => d.inside) });

const DRAWINGS = {
  network: (page) => show(page, 'view=unified&layers=network', { expand: true }),
  data: async (page) => merge([await show(page, 'view=unified&layers=data', { expand: true }), await show(page, 'view=flow'), await show(page, 'view=deploy')]),
  permission: async (page, ids) => {
    const drawings = [];
    for (const id of ids) for (const axis of ['role', 'target']) drawings.push(await show(page, `view=permission&mode=graph&axis=${axis}&item=${encodeURIComponent(id)}`));
    return merge(drawings);
  },
};

const ends = (spec) => {
  const both = spec.includes('<->');
  return { both, ends: spec.split(both ? '<->' : '->').map((x) => x.trim()) };
};

function checksOf(view, expected, { edges, nodes, inside }) {
  const drawn = (a, b) => edges.some(([s, t]) => s === a && t === b) || inside.some(([child, parent]) => child === a && parent === b);
  return [
    ...(expected.edges ?? []).map((spec) => {
      const { both, ends: [a, b] } = ends(spec);
      return { view, spec, ok: drawn(a, b) || (both && drawn(b, a)) };
    }),
    ...(expected.nodes ?? []).map((id) => ({ view, spec: `node ${id}`, ok: nodes.includes(id) })),
    ...(expected.absent ?? []).map((spec) => ({ view, spec: `余計: ${spec}`, ok: !drawn(...ends(spec).ends) })),
  ];
}

const idsIn = (spec) => [...new Set([...(spec.edges ?? []), ...(spec.absent ?? [])].flatMap((line) => ends(line).ends))];

for (const { name, dir, expected } of stacks) {
  test(`実例 ${name}: CLI が書いた図に、正解の線とノードを描き、機密値を出さない`, async () => {
    const { file, cleanup } = drawHtml(dir);
    const model = embeddedModel(readFileSync(file, 'utf8'));
    const planFile = join(dir, 'plan.json');
    const secrets = existsSync(planFile) ? secretsOf(JSON.parse(readFileSync(planFile, 'utf8'))) : [];
    const shown = secrets.filter((secret) => model.includes(JSON.stringify(secret).slice(1, -1).replaceAll('<', '\\u003c')));
    assert.deepEqual(shown.map((secret) => `${secret.slice(0, 3)}…`), []);
    const { page, errors, close } = await openFile(file, { width: 2400, height: 1400 });
    const checks = [];
    for (const [view, spec] of Object.entries(expected)) checks.push(...checksOf(view, spec, await DRAWINGS[view](page, idsIn(spec))));
    await close();
    const problems = checks.filter((c) => !c.ok).map((c) => `${c.view}: ${c.spec}`);
    cleanup();
    assert.deepEqual([...problems, ...errors], []);
  });
}
