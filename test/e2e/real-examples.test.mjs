import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeBrowser, openFile, press, settled } from '../support/viewer.mjs';
import { secretsOf } from '../support/plan-secrets.mjs';
import { FULL, REAL, drawHtml } from '../support/cli.mjs';

after(closeBrowser);

const COPY = '\u241f';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const GENERIC_LABEL = '参照';

const realStacks = readdirSync(REAL).flatMap((id) =>
  Object.entries(readJson(join(REAL, id, 'expected.json'))).map(([dir, { unnamed, ...expected }]) => ({ name: `${id}/${dir}`, dir: join(REAL, id, dir), plans: [join(REAL, id, dir, 'plan.json')], expected, unnamed })),
);

const STACK_DIRS = Object.freeze({ tf: 'terraform', workers: 'workers' });

function fullStack(cloud, id) {
  const dir = join(FULL, cloud, id);
  const { findings, unnamed, ...expected } = readJson(join(dir, 'expected.json'));
  const present = Object.entries(STACK_DIRS).filter(([, sub]) => existsSync(join(dir, sub)));
  const planOf = (sub) => join(dir, sub, 'plan.json');
  const stacks = present.map(([name, sub]) => (existsSync(planOf(sub)) ? `${name}=${planOf(sub)}:${join(dir, sub)}` : `${name}=${join(dir, sub)}`));
  return { name: `全部入り ${cloud}/${id}`, dir, stacks, plans: present.map(([, sub]) => planOf(sub)), expected, findings, unnamed };
}

const fullStacks = readdirSync(FULL).flatMap((cloud) => readdirSync(join(FULL, cloud)).map((id) => fullStack(cloud, id)));

const stacks = [...realStacks, ...fullStacks];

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

const unnamedOf = (model) => [...new Set(Object.values(JSON.parse(model).views).flatMap((view) => (view.edges ?? []).filter((e) => e.kind === 'flow' && e.label === GENERIC_LABEL).map((e) => `${e.source} -> ${e.target}`)))].toSorted();

const findingsOf = (model) => JSON.parse(model).findings.map((f) => `${f.rule} ${f.target} ${f.message}`).toSorted();

for (const { name, dir, stacks: specs, plans, expected, findings, unnamed = {} } of stacks) {
  test(`実例 ${name}: CLI が書いた図に、正解の線とノードを描き、機密値を出さない`, async () => {
    const { file, cleanup } = drawHtml(dir, { stacks: specs });
    const model = embeddedModel(readFileSync(file, 'utf8'));
    if (findings) assert.deepEqual(findingsOf(model), findings.toSorted());
    assert.deepEqual(unnamedOf(model), Object.keys(unnamed).toSorted(), '名前の無い線は、expected.json の unnamed に理由と書いたものだけ');
    assert.deepEqual(Object.entries(unnamed).filter(([, reason]) => typeof reason !== 'string' || !reason.trim()), [], 'unnamed には理由を書く');
    const secrets = plans.filter((plan) => existsSync(plan)).flatMap((plan) => secretsOf(readJson(plan)));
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
