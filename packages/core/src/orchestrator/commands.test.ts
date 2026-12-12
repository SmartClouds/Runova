import { describe, expect, it } from 'vitest';
import { readTestRun, suggestRunCommands } from './commands.js';

const suggest = (contents: Record<string, string>, extra: string[] = [], windows = false) =>
  suggestRunCommands({ files: [...Object.keys(contents), ...extra], contents }, { windows });

const pkg = (value: object) => JSON.stringify(value);

describe('suggestRunCommands', () => {
  it('uses the test script of the project with its package manager', () => {
    const contents = { 'package.json': pkg({ scripts: { test: 'vitest run' } }) };
    expect(suggest(contents, ['pnpm-lock.yaml'])).toEqual({
      test: 'pnpm test',
      setup: 'pnpm install --frozen-lockfile',
    });
    expect(suggest(contents, ['package-lock.json'])).toEqual({ test: 'npm test', setup: 'npm ci' });
    expect(suggest(contents, ['yarn.lock'])).toEqual({ test: 'yarn test', setup: 'yarn install' });
    expect(suggest(contents, ['bun.lock']).test).toBe('bun run test');
    expect(suggest(contents)).toEqual({ test: 'npm test', setup: 'npm install' });
  });

  it('does not take the placeholder of npm, or a script that keeps watching, for tests', () => {
    const placeholder = { scripts: { test: 'echo "Error: no test specified" && exit 1' } };
    expect(suggest({ 'package.json': pkg(placeholder) }).test).toBeNull();
    const watching = { scripts: { test: 'vitest' }, devDependencies: { vitest: '1' } };
    expect(suggest({ 'package.json': pkg(watching) }).test).toBe('npx vitest run');
    const watch = { scripts: { test: 'jest --watch' }, devDependencies: { jest: '1' } };
    expect(suggest({ 'package.json': pkg(watch) }).test).toBe('npx jest');
  });

  it('knows the other ecosystems', () => {
    expect(suggest({ 'go.mod': 'module x' })).toEqual({ test: 'go test ./...', setup: null });
    expect(suggest({ 'Cargo.toml': '[package]\nname="x"' }).test).toBe('cargo test');
    expect(suggest({ 'pyproject.toml': '[tool.pytest.ini_options]\n' }, ['uv.lock'])).toEqual({
      test: 'uv run pytest',
      setup: 'uv sync',
    });
    const gradle = { 'build.gradle': '' };
    expect(suggest(gradle, ['gradlew']).test).toBe('./gradlew test');
    expect(suggest(gradle, ['gradlew.bat'], true).test).toBe('gradlew.bat test');
  });

  it('goes into the folder when there is one test project and it is not at the top', () => {
    expect(suggest({ 'server/go.mod': 'module x' }).test).toBe('cd "server" && go test ./...');
    expect(suggest({ 'a/go.mod': 'module a', 'b/go.mod': 'module b' }).test).toBeNull();
  });

  it('has nothing to suggest for an empty project', () => {
    expect(suggest({})).toEqual({ test: null, setup: null });
  });
});

describe('readTestRun', () => {
  const run = (code: number | null, output = '', timedOut = false) =>
    readTestRun({ code, output, timedOut });

  it('goes by the exit code', () => {
    expect(run(0, '12 passed')).toBe('passed');
    expect(run(1, '1 failed')).toBe('failed');
  });

  it('takes a command that did not run as broken, not as a failing test', () => {
    expect(run(127, 'sh: vitst: command not found')).toBe('broken');
    expect(run(9009)).toBe('broken');
    expect(run(1, "'vitst' is not recognized as an internal or external command,")).toBe('broken');
    expect(run(1, 'npm error Missing script: "test"')).toBe('broken');
    expect(run(1, 'ERR_PNPM_NO_SCRIPT  Missing script: test')).toBe('broken');
    expect(run(null)).toBe('broken');
    expect(run(1, 'still going', true)).toBe('broken');
  });

  it('does not take a missing module in a test for a broken command', () => {
    expect(run(1, "Error: Cannot find module './parser'\n 1 failed")).toBe('failed');
  });

  it('never takes having no tests for a failing test', () => {
    expect(run(1, 'No test files found, exiting with code 1')).toBe('passed');
    expect(run(1, 'No tests found, exiting with code 1')).toBe('passed');
    expect(run(5, 'collected 0 items\n\nno tests ran in 0.01s')).toBe('passed');
  });
});
