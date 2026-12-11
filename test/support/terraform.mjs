import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { factsOf, planDocument } from './input.mjs';

function withFiles(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-tf-'));
  try {
    Object.entries(files).forEach(([path, text]) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    });
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const factsWithSource = (plan, files = {}) => withFiles(files, (dir) => factsOf(planDocument(plan), { dir }));

export const refsIn = (facts, address) => facts.configs[address]?.refs;
