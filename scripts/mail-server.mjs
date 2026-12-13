#!/usr/bin/env node
/**
 * Runs the mail server's .NET commands from `apps/mail/server`, where its `global.json` pins the
 * SDK and the test runner. From the repository root they would pick another SDK.
 *
 *   node scripts/mail-server.mjs build | test | coverage | format | format:check | snapshot
 *
 * `coverage` runs the tests and fails under the line floor below. `snapshot` accepts a changed API:
 * it rewrites the OpenAPI document the clients are written against, so read its diff.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineCoverage } from './mail-server-coverage.mjs';

const LINE_FLOOR = 95;

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'mail', 'server');
const solution = 'Runova.Mail.slnx';
const tests = ['test', '--project', join('tests', 'Runova.Mail.Tests')];

function dotnet(args, env = {}) {
  const result = spawnSync('dotnet', args, {
    cwd: serverRoot,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) {
    console.error(`Could not run dotnet: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function coverage() {
  const report = join(serverRoot, 'TestResults', 'coverage.xml');
  dotnet([
    ...tests,
    '--coverage',
    '--coverage-output-format',
    'cobertura',
    '--coverage-output',
    'coverage.xml',
    '--results-directory',
    join(serverRoot, 'TestResults'),
  ]);
  const { percent, files } = lineCoverage(readFileSync(report, 'utf-8'));
  for (const file of files.filter((f) => f.missing.length > 0)) {
    console.log(
      `${file.percent.toFixed(0).padStart(4)}%  ${file.name}  ${file.missing.join(', ')}`,
    );
  }
  console.log(`Lines: ${percent.toFixed(1)}% (floor ${LINE_FLOOR}%)`);
  if (percent < LINE_FLOOR) process.exit(1);
}

const commands = {
  build: () => dotnet(['build', solution]),
  test: () => dotnet(tests),
  coverage,
  format: () => dotnet(['format', solution]),
  'format:check': () => dotnet(['format', solution, '--verify-no-changes']),
  snapshot: () => dotnet(tests, { UPDATE_SNAPSHOTS: '1' }),
};

const command = commands[process.argv[2] ?? ''];
if (!command) {
  console.error(`Usage: node scripts/mail-server.mjs <${Object.keys(commands).join(' | ')}>`);
  process.exit(2);
}
command();
