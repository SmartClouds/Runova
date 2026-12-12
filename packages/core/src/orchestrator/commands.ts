import { type DetectionSnapshot, detectTestProjects } from '../testing/detect.js';
import type { TestFrameworkId } from '../testing/types.js';
import type { TestOutcome } from './events.js';

/** The commands a run needs: how to run the tests, and how to make a new worktree ready. */

export interface RunCommands {
  test: string | null;
  setup: string | null;
}

interface PackageFile {
  scripts?: Record<string, unknown>;
}

function parsePackage(text: string | undefined): PackageFile | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' ? (value as PackageFile) : null;
  } catch {
    return null;
  }
}

/** A script that stays open, or the placeholder `npm init` writes, says nothing about tests. */
function usableTestScript(script: unknown): boolean {
  if (typeof script !== 'string' || !script.trim()) return false;
  if (/no test specified/i.test(script) || /--watch(?!\S*=false)/.test(script)) return false;
  return !/(?:^|&&\s*)vitest\s*(?:$|&&)/.test(script.trim());
}

function frameworkCommand(
  framework: TestFrameworkId,
  has: (file: string) => boolean,
  windows: boolean,
): string | null {
  switch (framework) {
    case 'vitest':
      return 'npx vitest run';
    case 'jest':
      return 'npx jest';
    case 'mocha':
      return 'npx mocha';
    case 'pytest':
      if (has('uv.lock')) return 'uv run pytest';
      return has('poetry.lock') ? 'poetry run pytest' : 'python -m pytest';
    case 'go':
      return 'go test ./...';
    case 'cargo':
      return 'cargo test';
    case 'dotnet':
      return 'dotnet test';
    case 'flutter':
      return 'flutter test';
    case 'dart':
      return 'dart test';
    case 'phpunit':
      return windows ? 'vendor\\bin\\phpunit' : 'vendor/bin/phpunit';
    case 'rspec':
      return 'bundle exec rspec';
    case 'gradle':
      if (windows) return has('gradlew.bat') ? 'gradlew.bat test' : 'gradle test';
      return has('gradlew') ? './gradlew test' : 'gradle test';
    case 'maven':
      return 'mvn test';
    // Browser tests are slow and need a running app, so they are the user's to ask for.
    default:
      return null;
  }
}

/** What Runova would fill in. The user sees both commands before a run starts. */
export function suggestRunCommands(
  snapshot: DetectionSnapshot,
  options: { windows: boolean },
): RunCommands {
  const files = new Set(snapshot.files);
  const has = (file: string) => files.has(file);
  const manager = has('pnpm-lock.yaml')
    ? { test: 'pnpm test', setup: 'pnpm install --frozen-lockfile' }
    : has('yarn.lock')
      ? { test: 'yarn test', setup: 'yarn install' }
      : has('bun.lock') || has('bun.lockb')
        ? { test: 'bun run test', setup: 'bun install --frozen-lockfile' }
        : { test: 'npm test', setup: has('package-lock.json') ? 'npm ci' : 'npm install' };

  let setup: string | null = null;
  if (has('package.json')) setup = manager.setup;
  else if (has('uv.lock')) setup = 'uv sync';
  else if (has('poetry.lock')) setup = 'poetry install';
  else if (has('composer.json')) setup = 'composer install';
  else if (has('Gemfile')) setup = 'bundle install';

  const script = parsePackage(snapshot.contents['package.json'])?.scripts?.test;
  if (usableTestScript(script)) return { test: manager.test, setup };

  const projects = detectTestProjects(snapshot).filter(
    (project) => frameworkCommand(project.framework, has, options.windows) !== null,
  );
  const top = projects.find((project) => project.root === '');
  const chosen = top ?? (projects.length === 1 ? projects[0] : undefined);
  if (!chosen) return { test: null, setup };
  const inRoot = (file: string) => has(chosen.root ? `${chosen.root}/${file}` : file);
  const command = frameworkCommand(chosen.framework, inRoot, options.windows);
  return { test: chosen.root ? `cd "${chosen.root}" && ${command}` : command, setup };
}

const NO_TESTS = /\bno test files found\b|\bno tests found\b|\bno tests ran\b/i;
const DID_NOT_RUN =
  /is not recognized as an internal or external command|command not found|missing script:|ERR_PNPM_NO_SCRIPT|no such file or directory, open '[^']*package\.json'/i;

/**
 * What a run of the test command says. Two things look like a failing test and are not: a command
 * that could not run, and a suite with no tests in it.
 */
export function readTestRun(run: {
  code: number | null;
  output: string;
  timedOut: boolean;
}): TestOutcome {
  if (run.timedOut || run.code === null) return 'broken';
  if (run.code === 0) return 'passed';
  if (NO_TESTS.test(run.output)) return 'passed';
  if (run.code === 126 || run.code === 127 || run.code === 9009) return 'broken';
  return DID_NOT_RUN.test(run.output.slice(-4_000)) ? 'broken' : 'failed';
}
