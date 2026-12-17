import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/**
 * The studio channels bring the whole studio service with them, and the first import of it is a
 * cold transform of hundreds of files. On the Mac runner's hard disk, under coverage, that took
 * longer than the 20 s a hook gets, so a test file that only imported ./studio inside beforeEach
 * failed before its first test ran (CI #535 and #536, studioMedia.test.ts), and
 * expectChannelsCovered then also reported its channels as untested.
 *
 * Importing ./studio once at the top of the file moves that transform to collection, which has no
 * such limit; the hooks' own imports then reuse it. This test reads every test file in this folder
 * and asks each one that loads ./studio in a hook to do that.
 */
const dir = fileURLToPath(new URL('.', import.meta.url));

const loadsStudioInAHook = /loadIpc\(\s*\(\)\s*=>\s*import\('\.\/studio'\)/;
const preloadsStudio = /^await import\('\.\/studio'\);$/m;

it('every test that loads the studio channels in a hook imports them once at the top', () => {
  const files = readdirSync(dir).filter((name) => name.endsWith('.test.ts'));
  const loading = files.filter((name) =>
    loadsStudioInAHook.test(readFileSync(`${dir}/${name}`, 'utf8')),
  );
  const missing = loading.filter(
    (name) => !preloadsStudio.test(readFileSync(`${dir}/${name}`, 'utf8')),
  );

  // The search itself has to find the studio tests, or it proves nothing.
  expect(loading).toContain('studioMedia.test.ts');
  expect(missing).toEqual([]);
});
