import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { createProject, type LaunchedApp, launchApp, openWorkspace } from './app';

/**
 * A team of agents through the real app (E152). Everything is real but the models: the worktrees,
 * the test runs, the terminals, the hooks and the merges. `fixtures/fakeTeamClaude.cjs` plays the
 * head, the reviewer and the workers, writes real tests and code, and logs what it did.
 */

const FAKE_TEAM = join(__dirname, 'fixtures', 'fakeTeamClaude.cjs');
const TEST_COMMAND = 'node tests/run.cjs';

/** Runs every test file of the project. There is nothing to fail before the first one exists. */
const RUN_TESTS = `const fs = require('node:fs');
const path = require('node:path');
for (const file of fs.readdirSync(__dirname)) {
  if (file.endsWith('.test.cjs')) require(path.join(__dirname, file));
}
console.log('all good');
`;

let launched: LaunchedApp | undefined;

// biome-ignore lint/correctness/noEmptyPattern: Playwright wants its fixtures destructured
test.afterEach(async ({}, info) => {
  if (launched && info.status !== info.expectedStatus) {
    // The temp folder goes with the app, so what the team did is kept with the failure.
    const log = join(launched.root, 'fake-team.log');
    if (existsSync(log)) await info.attach('fake-team.log', { path: log });
    const runs = await launched.page
      .evaluate(() => (window as unknown as { runova: Api }).runova.orchestrator.runs())
      .catch((error: unknown) => String(error));
    await info.attach('team-runs.json', { body: JSON.stringify(runs, null, 2) });
  }
  await launched?.close();
  launched = undefined;
});

interface Api {
  orchestrator: {
    runs(): Promise<{ state: { phase: string; paused: unknown } }[]>;
  };
}

interface FakeEntry {
  at: number;
  kind: string;
  taskId?: string;
  seat?: string;
  sessionId?: string;
  args?: string[];
  text?: string;
}

function write(root: string, path: string, content: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function git(app: LaunchedApp, ...args: string[]): string {
  return execFileSync('git', args, { cwd: app.projectDir, encoding: 'utf8' }).trim();
}

/** A committed project with a test command, and the scenario the fake team plays in it. */
function seedProject(app: LaunchedApp, scenario: object): void {
  write(app.projectDir, 'tests/run.cjs', RUN_TESTS);
  write(
    app.projectDir,
    '.fake-team.json',
    JSON.stringify({ log: join(app.root, 'fake-team.log'), ...scenario }),
  );
  git(app, 'init', '-q', '-b', 'main');
  git(app, 'config', 'user.name', 'e2e');
  git(app, 'config', 'user.email', 'e2e@example.com');
  git(app, 'config', 'core.autocrlf', 'false');
  git(app, 'config', 'commit.gpgsign', 'false');
  git(app, 'add', '-A');
  git(app, 'commit', '-q', '-m', 'chore: start');
}

function seedTask(app: LaunchedApp, id: string, title: string, depends: string[] = []): void {
  write(
    app.projectDir,
    `docs/tasks/${id}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`,
    [
      '---',
      `id: ${id}`,
      `title: ${title}`,
      'status: todo',
      `order: ${Number(id.slice(1))}`,
      `depends: [${depends.join(', ')}]`,
      'specs: []',
      '---',
      '',
      '## Goal',
      `${title}.`,
      '',
      '## Acceptance criteria',
      '- [ ] It works.',
      '',
    ].join('\n'),
  );
}

function statusOf(app: LaunchedApp, id: string): string | null {
  const folder = join(app.projectDir, 'docs', 'tasks');
  const file = existsSync(folder) && readdirSync(folder).find((name) => name.startsWith(`${id}-`));
  if (!file) return null;
  return /^status:\s*(\S+)/m.exec(readFileSync(join(folder, file), 'utf8'))?.[1] ?? null;
}

function fakeLog(app: LaunchedApp): FakeEntry[] {
  const file = join(app.root, 'fake-team.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FakeEntry);
}

/** When a task's building started and ended, from what the fake worker wrote down. */
function building(app: LaunchedApp, taskId: string): { start: number; end: number } {
  const entries = fakeLog(app).filter((entry) => entry.taskId === taskId);
  return {
    start: entries.find((entry) => entry.kind === 'build-start')?.at ?? Number.NaN,
    end: entries.findLast((entry) => entry.kind === 'build-end')?.at ?? Number.NaN,
  };
}

function launchTeamApp(reuseRoot?: string): Promise<LaunchedApp> {
  return launchApp({
    settings: { defaultCliId: 'claude-code' },
    claudeScript: FAKE_TEAM,
    ...(reuseRoot ? { reuseRoot } : {}),
  });
}

async function openOrchestrator(page: Page): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/orchestrator';
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Start a team' }).first()).toBeVisible();
}

const inbox = (page: Page) => page.getByRole('region', { name: 'Waiting for you' });
const taskRow = (page: Page, id: string) =>
  page.getByRole('list', { name: 'Tasks', exact: true }).locator(`[data-task="${id}"]`);

test('takes a goal to landed work: two tasks at once, questions, and a review sent back', async () => {
  test.setTimeout(300_000);
  launched = await launchTeamApp();
  const { page, projectDir } = launched;
  seedProject(launched, {
    proposal: {
      summary: 'Two parts and a page on top.',
      add: [
        { id: 'T001', title: 'Count the cart', acceptance: ['It counts.'] },
        { id: 'T002', title: 'Show the price', acceptance: ['It shows.'] },
        { id: 'T003', title: 'Pay', depends: ['T001', 'T002'], acceptance: ['It pays.'] },
      ],
    },
    parallel: 2,
    delay: { T001: 8_000, T002: 8_000 },
    ask: { T003: 'Euros or dollars?' },
    options: ['Euros', 'Dollars'],
    reviews: { T001: ['changes'] },
  });
  await createProject(launched);
  await openOrchestrator(page);

  await page.getByRole('button', { name: 'Start a team' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Start a team' });
  await dialog.getByLabel('Goal', { exact: true }).fill('Let customers pay for their cart');
  await dialog.getByLabel('Test command').fill(TEST_COMMAND);
  await expect(
    dialog.getByRole('switch', { name: 'Let the head decide what runs in parallel' }),
  ).toBeChecked();
  await dialog.getByRole('button', { name: 'Start team' }).click();

  // Nobody starts before the user has seen who does what.
  await expect(inbox(page).getByText('Opus has a plan for 3 tasks')).toBeVisible({
    timeout: 60_000,
  });
  await expect(inbox(page).getByText('Up to 2 tasks run side by side.')).toBeVisible();
  expect(fakeLog(launched).filter((entry) => entry.kind === 'launch')).toEqual([]);
  await inbox(page).getByRole('button', { name: 'Approve plan' }).click();

  // T003 has a question only the user can answer. The other two are merged by then.
  await expect(inbox(page).getByText(/asks about T003/)).toBeVisible({ timeout: 180_000 });
  await expect(taskRow(page, 'T001')).toContainText('Done');
  await expect(taskRow(page, 'T002')).toContainText('Done');
  const one = building(launched, 'T001');
  const two = building(launched, 'T002');
  expect(Math.max(one.start, two.start)).toBeLessThan(Math.min(one.end, two.end));
  // Nothing of it is in the user's own folder yet.
  expect(existsSync(join(projectDir, 'src'))).toBe(false);
  await inbox(page).getByRole('button', { name: 'Dollars' }).click();

  await expect(inbox(page).getByText('The work is ready to land')).toBeVisible({
    timeout: 90_000,
  });
  await expect(inbox(page).getByText(/All tests pass on the merged work/)).toBeVisible();
  await inbox(page).getByRole('button', { name: 'Land the work' }).click();
  await expect(page.getByText('Finished', { exact: true })).toBeVisible({ timeout: 30_000 });

  expect(execFileSync('node', ['tests/run.cjs'], { cwd: projectDir, encoding: 'utf8' })).toContain(
    'all good',
  );
  // The review sent T001 back once, so its second version is the one that landed.
  expect(readFileSync(join(projectDir, 'src/T001.cjs'), 'utf8')).toContain('version: 2');
  for (const id of ['T001', 'T002', 'T003']) expect(statusOf(launched, id)).toBe('done');
  // The worktrees and branches of the team are cleared away once the work has landed.
  await expect
    .poll(() => git(launched as LaunchedApp, 'branch', '--list', 'runova/team/*'))
    .toBe('');
  expect(git(launched, 'worktree', 'list').split('\n')).toHaveLength(1);
  const answered = fakeLog(launched).find((entry) => entry.text?.includes('Euros or dollars?'));
  expect(answered?.text).toContain('Dollars');

  // Who did what can be read afterwards, in the run and over everything.
  await taskRow(page, 'T001').getByRole('button').first().click();
  await expect(taskRow(page, 'T001')).toContainText('Sent back');
  await expect(taskRow(page, 'T001')).toContainText('An empty cart breaks it.');
  await page.getByRole('button', { name: 'Back to all runs' }).click();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('list', { name: 'History' });
  await page.getByLabel('Search the history').fill('Euros or dollars');
  await expect(history.getByText('Dollars').first()).toBeVisible();
  await expect(history.getByText('Approved the plan', { exact: false })).toHaveCount(0);
});

test('takes tasks from the Tasks tab one at a time when the switch is off', async () => {
  test.setTimeout(240_000);
  launched = await launchTeamApp();
  const { page } = launched;
  seedTask(launched, 'T001', 'Count the cart');
  seedTask(launched, 'T002', 'Show the price');
  // The head would like two at once, and answers the question by itself.
  seedProject(launched, {
    parallel: 2,
    delay: { T001: 2_000, T002: 2_000 },
    ask: { T001: 'Which port?' },
    answers: { 'Which port?': 'Use 8080.' },
  });
  await openWorkspace(launched);
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await page.getByRole('button', { name: 'More ways to run' }).click();
  await page.getByRole('menuitem', { name: /Run with a team/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Start a team' });
  await expect(dialog.getByText('2 of 2 open tasks picked')).toBeVisible();
  await dialog.getByLabel('Test command').fill(TEST_COMMAND);
  await dialog.getByRole('switch', { name: 'Let the head decide what runs in parallel' }).click();
  await dialog.getByRole('switch', { name: 'Show me the plan first' }).click();
  await dialog.getByRole('switch', { name: 'Land by itself' }).click();
  await dialog.getByRole('button', { name: 'Start team' }).click();

  const strip = page.getByRole('region', { name: 'Team at work' });
  await expect(strip).toBeVisible();
  await expect(page.getByRole('listitem', { name: /^T001 .*Sonnet \d/ })).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(() => statusOf(launched as LaunchedApp, 'T002'), { timeout: 150_000 })
    .toBe('done');
  await expect(strip).toHaveCount(0, { timeout: 60_000 });
  expect(existsSync(join(launched.projectDir, 'src/T002.cjs'))).toBe(true);
  expect(building(launched, 'T001').end).toBeLessThan(building(launched, 'T002').start);
  expect(
    fakeLog(launched).some((entry) => entry.kind === 'turn' && entry.text?.includes('Use 8080.')),
  ).toBe(true);

  // The task itself knows who planned, built, answered and reviewed it.
  await page.getByRole('button', { name: /^T001/ }).first().click();
  const details = page.getByRole('complementary', { name: 'T001 details' });
  await details.getByRole('button', { name: 'History' }).click();
  await expect(details.getByText('Opus answered:')).toBeVisible();
  await expect(details.getByText('Accepted', { exact: true })).toBeVisible();
});

test('goes on after Runova was closed in the middle of it', async () => {
  test.setTimeout(300_000);
  launched = await launchTeamApp();
  seedTask(launched, 'T001', 'Count the cart');
  seedProject(launched, { delay: { T001: 60_000 } });
  await createProject(launched);
  const { root } = launched;
  await openOrchestrator(launched.page);
  await launched.page.getByRole('button', { name: 'Start a team' }).first().click();
  const dialog = launched.page.getByRole('dialog', { name: 'Start a team' });
  await dialog.getByRole('button', { name: /Take tasks from the board/ }).click();
  await dialog.getByLabel('Test command').fill(TEST_COMMAND);
  await dialog.getByRole('switch', { name: 'Show me the plan first' }).click();
  await dialog.getByRole('button', { name: 'Start team' }).click();
  await expect
    .poll(() => Number.isFinite(building(launched as LaunchedApp, 'T001').start), {
      timeout: 90_000,
    })
    .toBe(true);

  const { closeApp } = await import('./app');
  await closeApp(launched.app, root);
  // The second time around the agent is quick. The scenario is read from its own worktree.
  for (const entry of fakeLog(launched)) {
    const cwd = (entry as FakeEntry & { cwd?: string }).cwd;
    if (entry.kind !== 'launch' || !cwd) continue;
    write(cwd, '.fake-team.json', JSON.stringify({ log: join(root, 'fake-team.log') }));
  }
  launched = await launchTeamApp(root);
  const { page } = launched;
  await openOrchestrator(page);
  await page
    .getByRole('button', { name: /Count the cart/ })
    .first()
    .click();
  await expect(inbox(page).getByText('Runova was closed while the team was working')).toBeVisible();
  await inbox(page).getByRole('button', { name: 'Resume' }).click();
  await expect(inbox(page).getByText('The work is ready to land')).toBeVisible({
    timeout: 120_000,
  });
  await inbox(page).getByRole('button', { name: 'Land the work' }).click();
  await expect(page.getByText('Finished', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(existsSync(join(launched.projectDir, 'src/T001.cjs'))).toBe(true);
});
