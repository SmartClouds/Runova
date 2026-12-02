import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every layout's <main> has tabindex="-1" so the skip link can move focus into it. Clicking the
 * page focuses it too, and a key press after that (Ctrl, Shift) makes Chrome match :focus-visible,
 * which drew the focus ring as a box around the whole page. global.css turns the ring off for it.
 */

const css = readFileSync(
  fileURLToPath(new URL('../src/styles/global.css', import.meta.url)),
  'utf8',
);

describe('main focus ring', () => {
  it('is not drawn around the skip link target', () => {
    expect(css).toMatch(/main\[tabindex="-1"\]:focus-visible\s*\{\s*outline:\s*none;\s*\}/);
  });

  it('stays on for everything else', () => {
    expect(css).toMatch(/(^|\s):focus-visible\s*\{\s*outline:\s*2px solid hsl\(var\(--ring\)\);/m);
  });
});
