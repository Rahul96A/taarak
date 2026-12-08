/// <reference types="node" />
import { readFileSync } from 'fs';
import { join } from 'path';

// The chart geometry and names are copied from the backend so the screen and the PDF draw the
// same chart. This guards against the copies drifting apart.
const root = join(__dirname, '..', '..', '..');
const pairs: Array<[string, string]> = [
  ['apps/mobile/src/chart/layout.ts', 'backend/src/astro/layout.ts'],
  ['apps/mobile/src/astro/names.ts', 'backend/src/astro/names.ts'],
];
// The leading doc comment differs (each copy names the other); everything after it must match.
const norm = (s: string): string => s.replace(/\r\n/g, '\n').replace(/^\s*\/\*\*[\s\S]*?\*\/\s*/, '').trim();

describe('shared chart code', () => {
  it.each(pairs)('%s matches %s', (a, b) => {
    expect(norm(readFileSync(join(root, a), 'utf8'))).toBe(norm(readFileSync(join(root, b), 'utf8')));
  });
});
