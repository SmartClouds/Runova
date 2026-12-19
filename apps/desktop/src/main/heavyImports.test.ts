import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/**
 * Anything in the main process that imports @runova/studio/node, directly or through other modules,
 * brings the whole Studio service with it, and the first import of that is a cold transform of
 * hundreds of files. On the Mac runner's hard disk, under coverage, it took longer than the 20 s a
 * hook or a test gets: studioMedia.test.ts failed that way in CI #535 and #536, and
 * studio/host.test.ts in #543.
 *
 * A test file that imports such a module at the top moves the transform to collection, which has no
 * such limit, and the imports in its hooks and tests (made again after vi.resetModules) reuse the
 * transformed files. This test reads every main process test and fails for any that imports such a
 * module only inside a hook or a test, unless it is mocked or something imported at the top already
 * brings it in.
 */
const main = fileURLToPath(new URL('.', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

const files = walk(main).filter((path) => path.endsWith('.ts'));
const sources = files.filter((path) => !path.endsWith('.test.ts'));
const tests = files.filter((path) => path.endsWith('.test.ts'));

// Every file is read once here, concurrently and at collection, which has no time limit. Read one
// by one inside the test, the 1,800 files took longer than its 20 s on the Mac runner's cold disk
// (CI 50445994507), as githubCli.test.ts's scan once did.
const text = new Map(
  await Promise.all(files.map(async (path) => [path, await readFile(path, 'utf8')] as const)),
);
const known = new Set(files);
const sourceOf = (path: string) => text.get(path) ?? '';

function resolveFrom(from: string, spec: string): string | undefined {
  const target = resolve(dirname(from), spec);
  return [`${target}.ts`, join(target, 'index.ts')].find(
    (path) => known.has(path) || existsSync(path),
  );
}

const relativeSpecs = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].map((match) => match[1] as string);

// What each module imports for real, leaving out `import type`, which loads nothing.
const imports = new Map(
  sources.map((path) => {
    const source = sourceOf(path);
    const specs = relativeSpecs(
      source,
      /^(?:import|export)\s(?!type\b)[^;]*?from '(\.{1,2}\/[^']+)'/gms,
    );
    return [path, specs.flatMap((spec) => resolveFrom(path, spec) ?? [])];
  }),
);

function reach(starts: Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length > 0) {
    const next = stack.pop() as string;
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...(imports.get(next) ?? []));
  }
  return seen;
}

const heavy = new Set(
  sources.filter((path) => sourceOf(path).includes("from '@runova/studio/node'")),
);
for (let grew = true; grew; ) {
  grew = false;
  for (const [path, targets] of imports) {
    if (!heavy.has(path) && targets.some((target) => heavy.has(target))) {
      heavy.add(path);
      grew = true;
    }
  }
}

/** The heavy modules a test file imports only inside its hooks and tests. */
function coldImports(path: string): string[] {
  const source = sourceOf(path);
  const resolveAll = (specs: string[]) => specs.flatMap((spec) => resolveFrom(path, spec) ?? []);
  const mocked = new Set(resolveAll(relativeSpecs(source, /vi\.mock\(\s*'(\.{1,2}\/[^']+)'/g)));
  // An indented import is inside a function; one at the start of a line runs at collection.
  const inner = resolveAll(relativeSpecs(source, /^\s+.*import\(\s*'(\.{1,2}\/[^']+)'\s*\)/gm));
  const top = resolveAll(
    relativeSpecs(
      source,
      /^(?:import (?!type\b)[^;]*? from |(?:const [^=]*= )?await import\(\s*)'(\.{1,2}\/[^']+)'/gm,
    ),
  );
  const warm = reach(top);
  const cold = inner.filter(
    (target) => heavy.has(target) && !mocked.has(target) && !warm.has(target),
  );
  return [...new Set(cold)].map((target) => relative(main, target));
}

it('finds the modules that bring the Studio service with them', () => {
  const names = [...heavy].map((path) => relative(main, path));
  expect(names).toContain(join('studio', 'index.ts'));
  expect(names).toContain(join('ipc', 'studio.ts'));
  // A module that has nothing to do with Studio stays light, or the rule would ask too much.
  expect(names).not.toContain('keepRunning.ts');
});

it('every test imports such a module once at the top before it imports it in a hook or test', () => {
  const missing = Object.fromEntries(
    tests
      .map((path) => [relative(main, path), coldImports(path)] as const)
      .filter(([, cold]) => cold.length > 0),
  );
  // Add `await import('<module>');` at the top of each file listed here, after its vi.mock calls.
  expect(missing).toEqual({});
});
