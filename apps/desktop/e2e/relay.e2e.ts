import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { initGitRepo, type LaunchedApp, launchApp, openWorkspace } from './app';

/**
 * Relay (E26) through the real app: main starts each leg's terminal, the fake `claude`
 * (fixtures/fakeRelayClaude.cjs) runs the relay hooks it is given, writes the handoff its scenario
 * asks for and goes idle at its prompt, and the relay ticks the task files over. The fake logs
 * everything it does to FAKE_RELAY_LOG, so the tests can see which hooks answered what.
 */

const FAKE_CLAUDE = join(__dirname, 'fixtures', 'fakeRelayClaude.cjs');

let launched: LaunchedApp | undefined;

// biome-ignore lint/correctness/noEmptyPattern: Playwright wants its fixtures destructured
test.afterEach(async ({}, info) => {
  if (launched && info.status !== info.expectedStatus) {
    // The temp folder goes with the app, so what the fake did is kept with the failure.
    const log = join(launched.projectDir, '.fake-relay.log');
    if (existsSync(log)) await info.attach('fake-relay.log', { path: log });
    const runs = await launched.page
      .evaluate(async () => {
        const api = (
          window as unknown as {
            runova: {
              projects: { list(): Promise<{ id: string }[]> };
              relay: { runs(id: string): Promise<unknown[]> };
            };
          }
        ).runova;
        const projects = await api.projects.list();
        return Promise.all(projects.map((project) => api.relay.runs(project.id)));
      })
      .catch((error: unknown) => String(error));
    await info.attach('relay-runs.json', { body: JSON.stringify(runs, null, 2) });
  }
  await launched?.close();
  launched = undefined;
});

interface FakeEntry {
  kind: string;
  taskId?: string;
  legNo?: number;
  outcome?: string;
  by?: string;
  mode?: string;
  args?: string[];
  /** What a headless planner run was told the user answered. */
  answers?: string[];
}

function write(root: string, path: string, content: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function taskFile(id: string, title: string, order: number, depends: string[] = []): string {
  return [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    'status: todo',
    'epic: E01',
    `order: ${order}`,
    `depends: [${depends.join(', ')}]`,
    'estimate: 40000',
    'budget: 200000',
    'specs: []',
    '---',
    '',
    '## Goal',
    `${title}.`,
    '',
    '## Acceptance criteria',
    '- [ ] It works.',
    '',
  ].join('\n');
}

function seedTasks(projectDir: string, tasks: [string, string, string[]?][]): void {
  tasks.forEach(([id, title, depends], index) => {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    write(projectDir, `docs/tasks/${id}-${slug}.md`, taskFile(id, title, index + 1, depends));
  });
}

function statusOf(projectDir: string, id: string): string | null {
  const folder = join(projectDir, 'docs', 'tasks');
  if (!existsSync(folder)) return null;
  const file = readdirSync(folder).find((name) => name.startsWith(`${id}-`));
  if (!file) return null;
  return /^status:\s*(\S+)/m.exec(readFileSync(join(folder, file), 'utf-8'))?.[1] ?? null;
}

/** What the fake `claude` did, in order. It logs into the folder it runs in. */
function fakeLog(projectDir: string): FakeEntry[] {
  const file = join(projectDir, '.fake-relay.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf-8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FakeEntry);
}

function launchRelayApp(): Promise<LaunchedApp> {
  return launchApp({ settings: { defaultCliId: 'claude-code' }, claudeScript: FAKE_CLAUDE });
}

type RelayApi = {
  relay: {
    start(input: unknown): Promise<{ ok: boolean; error?: string; run?: { id: string } }>;
    runs(projectId: string): Promise<{ id: string; status: string; pauseReason: string | null }[]>;
    applyProposal(projectId: string, proposal: unknown, options?: unknown): Promise<unknown>;
    redo(input: unknown): Promise<{ redone: string[]; started: boolean; error?: string }>;
    decompose(input: unknown): Promise<{ ok: boolean; error?: string; proposal?: unknown }>;
  };
};

async function startRelay(page: Page, input: Record<string, unknown>): Promise<string> {
  const result = await page.evaluate(
    (payload) => (window as unknown as { runova: RelayApi }).runova.relay.start(payload),
    input,
  );
  expect(result.ok, result.error).toBe(true);
  return result.run?.id ?? '';
}

async function runsOf(page: Page, projectId: string) {
  return page.evaluate(
    (id) => (window as unknown as { runova: RelayApi }).runova.relay.runs(id),
    projectId,
  );
}

async function openTasksTab(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await expect(page.getByRole('list', { name: 'Relay track' })).toBeVisible();
}

test('runs two tasks in order, rolling the second over into a new session', async () => {
  test.setTimeout(180_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [
    ['T001', 'Board columns', []],
    ['T002', 'Card moves', ['T001']],
  ]);
  write(projectDir, '.fake-relay.json', JSON.stringify({ legs: { T002: ['continue', 'done'] } }));
  const projectId = await openWorkspace(launched);
  await openTasksTab(page);
  await expect(page.getByRole('listitem', { name: /T001 Board columns/ })).toBeVisible();

  await page.getByRole('button', { name: 'Run relay' }).first().click();

  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 60_000 }).toBe('done');
  await expect.poll(() => statusOf(projectDir, 'T002'), { timeout: 90_000 }).toBe('done');

  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(launches).toHaveLength(3);
  expect(launches[0]).toContain('task T001');
  expect(launches[1]).toMatch(/task T002 .*session 1/);
  expect(launches[2]).toMatch(/task T002 .*session 2/);
  // Every leg gets the relay hooks, and none of them the user's saved launch defaults.
  for (const line of launches) expect(line).toContain('claude-relay-settings.json');

  await expect(page.getByRole('listitem', { name: /T002 Card moves, Done/ })).toBeVisible();
  await expect.poll(async () => (await runsOf(page, projectId))[0]?.status).toBe('done');
  const handoff = readFileSync(join(projectDir, 'docs/tasks/handoffs/T002.md'), 'utf-8');
  expect(handoff).toContain('leg: 2');
});

test('tells a session near its budget to hand off, and finishes the task in a fresh one', async () => {
  test.setTimeout(150_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Patient search', []]]);
  // 170K of a 200K budget is past the guard (80%); the second session starts small again.
  write(projectDir, '.fake-relay.json', JSON.stringify({ context: { T001: [170_000, 20_000] } }));
  const projectId = await openWorkspace(launched);
  await startRelay(page, { projectId, trigger: { kind: 'now' } });

  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 90_000 }).toBe('done');
  const log = fakeLog(projectDir);
  const guard = log.find((entry) => entry.kind === 'guard') as FakeEntry & { text?: string };
  expect(guard?.text).toMatch(/handoff/i);
  expect(log.filter((entry) => entry.kind === 'handoff').map((entry) => entry.outcome)).toEqual([
    'continue',
    'done',
  ]);
  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(launches).toHaveLength(2);
  expect(launches[1]).toMatch(/session 2/);
});

test('runs past the budget without a hand-off when told to', async () => {
  test.setTimeout(120_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Patient search', []]]);
  write(projectDir, '.fake-relay.json', JSON.stringify({ context: { T001: [170_000] } }));
  const projectId = await openWorkspace(launched);
  await startRelay(page, {
    projectId,
    trigger: { kind: 'now' },
    options: { runPastBudget: true },
  });

  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 90_000 }).toBe('done');
  const log = fakeLog(projectDir);
  expect(log.some((entry) => entry.kind === 'guard')).toBe(false);
  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(launches).toHaveLength(1);
  expect(launches[0]).toMatch(/no context limit/);
});

test('keeps handing off past the session limit when told to keep rolling', async () => {
  test.setTimeout(240_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Patient search', []]]);
  write(
    projectDir,
    '.fake-relay.json',
    JSON.stringify({ legs: { T001: ['continue', 'continue', 'continue', 'done'] } }),
  );
  const projectId = await openWorkspace(launched);
  await startRelay(page, {
    projectId,
    trigger: { kind: 'now' },
    options: { maxLegsPerTask: 2, keepRolling: true },
  });

  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 200_000 }).toBe('done');
  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(launches).toHaveLength(4);
  await expect.poll(async () => (await runsOf(page, projectId))[0]?.status).toBe('done');
});

test('runs the next task with a model and effort changed while the relay is live', async () => {
  test.setTimeout(150_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [
    ['T001', 'Board columns', []],
    ['T002', 'Card moves', ['T001']],
  ]);
  const projectId = await openWorkspace(launched);
  // Reviewing each task pauses the relay after T001, so the change lands between the two.
  const relayId = await startRelay(page, {
    projectId,
    trigger: { kind: 'now' },
    options: { reviewEachTask: true },
  });
  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 60_000 }).toBe('done');
  await expect
    .poll(async () => (await runsOf(page, projectId))[0]?.status, { timeout: 30_000 })
    .toBe('paused');

  await page.evaluate(
    async ({ id, run }) => {
      const api = (
        window as unknown as {
          runova: {
            relay: {
              saveSettings(projectId: string, patch: unknown): Promise<unknown>;
              resume(relayId: string): Promise<void>;
            };
          };
        }
      ).runova.relay;
      await api.saveSettings(id, { defaults: { model: 'sonnet', effort: 'low' } });
      await api.resume(run);
    },
    { id: projectId, run: relayId },
  );

  await expect.poll(() => statusOf(projectDir, 'T002'), { timeout: 60_000 }).toBe('done');
  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(launches).toHaveLength(2);
  expect(launches[0]).not.toContain('sonnet');
  expect(launches[1]).toMatch(/--model sonnet/);
  expect(launches[1]).toMatch(/--effort low/);
});

test('pauses on a blocked handoff and leaves the task blocked', async () => {
  test.setTimeout(120_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [
    ['T001', 'Pick a database', []],
    ['T002', 'Store patients', ['T001']],
  ]);
  write(projectDir, '.fake-relay.json', JSON.stringify({ legs: { T001: ['blocked'] } }));
  const projectId = await openWorkspace(launched);
  await startRelay(page, { projectId, trigger: { kind: 'now' } });

  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 60_000 }).toBe('blocked');
  await expect
    .poll(async () => (await runsOf(page, projectId))[0]?.status, { timeout: 30_000 })
    .toBe('paused');
  expect(statusOf(projectDir, 'T002')).toBe('todo');
  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(launches).toHaveLength(1);
});

test('approves a clean plan through the hook and switches the session to auto mode', async () => {
  test.setTimeout(120_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Search page', []]]);
  write(projectDir, '.fake-relay.json', JSON.stringify({}));
  const projectId = await openWorkspace(launched);
  await startRelay(page, {
    projectId,
    trigger: { kind: 'now' },
    options: { planFirst: true, afterPlanMode: 'auto' },
  });

  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 60_000 }).toBe('done');
  const launch = launched.claudeLaunches().find((line) => line.includes('Runova Relay')) ?? '';
  expect(launch).toContain('--permission-mode plan');
  const approval = fakeLog(projectDir).find((entry) => entry.kind === 'plan-approved');
  expect(approval).toMatchObject({ by: 'hook', mode: 'auto' });
});

test('holds a plan with open questions for the user', async () => {
  test.setTimeout(120_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Search page', []]]);
  write(projectDir, '.fake-relay.json', JSON.stringify({ plan: { T001: 'questions' } }));
  const projectId = await openWorkspace(launched);
  await startRelay(page, { projectId, trigger: { kind: 'now' }, options: { planFirst: true } });

  await expect
    .poll(() => fakeLog(projectDir).some((entry) => entry.kind === 'plan-waiting'), {
      timeout: 60_000,
    })
    .toBe(true);
  // Long enough for a wrong approval (by hook or by typing the menu digit) to have happened.
  await page.waitForTimeout(5_000);
  expect(fakeLog(projectDir).some((entry) => entry.kind === 'plan-approved')).toBe(false);
  expect(statusOf(projectDir, 'T001')).toBe('in-progress');
});

test('splits a request with the planner and runs it after a task the relay is working on', async () => {
  test.setTimeout(180_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Login', []]]);
  write(
    projectDir,
    '.fake-relay.json',
    JSON.stringify({
      // T001 works long enough for the split to be planned and scheduled behind it.
      delay: { T001: 12_000 },
      proposal: {
        summary: 'Two tasks for search.',
        add: [
          { id: 'T002', title: 'Search API', depends: ['T001'], estimate: 60000 },
          { id: 'T003', title: 'Search page', depends: ['T002'], estimate: 80000 },
        ],
        change: [],
        split: [],
        remove: [],
      },
    }),
  );
  const projectId = await openWorkspace(launched);
  await startRelay(page, { projectId, trigger: { kind: 'now' } });
  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 30_000 }).toBe('in-progress');

  const planned = await page.evaluate(
    (id) =>
      (window as unknown as { runova: RelayApi }).runova.relay.decompose({
        requestId: 'split-e2e',
        projectId: id,
        request: 'Add patient search with an API and a page.',
        cliId: 'claude-code',
      }),
    projectId,
  );
  expect(planned.ok, planned.error).toBe(true);
  await page.evaluate(
    ({ id, proposal }) =>
      (window as unknown as { runova: RelayApi }).runova.relay.applyProposal(id, proposal),
    { id: projectId, proposal: planned.proposal },
  );
  expect(statusOf(projectDir, 'T003')).toBe('todo');
  const runId = await startRelay(page, {
    projectId,
    only: ['T002', 'T003'],
    trigger: { kind: 'after-task', projectId, taskId: 'T001' },
  });
  // The split joins the relay that runs T001 rather than starting a second one.
  expect((await runsOf(page, projectId)).map((run) => run.id)).toEqual([runId]);

  await expect.poll(() => statusOf(projectDir, 'T003'), { timeout: 120_000 }).toBe('done');
  const order = fakeLog(projectDir)
    .filter((entry) => entry.kind === 'launch' && entry.taskId)
    .map((entry) => entry.taskId);
  expect(order).toEqual(['T001', 'T002', 'T003']);
  await openTasksTab(page);
  await expect(page.getByRole('listitem', { name: /T003 Search page, Done/ })).toBeVisible();
});

test('the planner asks before it splits, and plans with the answers from Prompt Builder', async () => {
  test.setTimeout(150_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Login', []]]);
  write(
    projectDir,
    '.fake-relay.json',
    JSON.stringify({
      clarify: [{ question: 'Search patients or doctors?', options: ['Patients', 'Doctors'] }],
      proposal: {
        summary: 'One task for patient search.',
        add: [{ id: 'T002', title: 'Patient search', depends: ['T001'], estimate: 60000 }],
        change: [],
        split: [],
        remove: [],
      },
    }),
  );
  await openWorkspace(launched);
  await page.evaluate(() => {
    location.hash = '#/prompt-builder';
  });
  await page.getByLabel('Your request').fill('Add search.');
  await page.getByRole('button', { name: 'Split into tasks' }).click();

  const dialog = page.getByRole('dialog', { name: 'Split into tasks' });
  await dialog.getByRole('combobox', { name: 'Project' }).click();
  await page.getByRole('option', { name: /e2e project/ }).click();
  const plan = dialog.getByRole('button', { name: 'Plan tasks' });
  await expect(plan).toBeEnabled({ timeout: 15_000 });
  await plan.click();

  const questions = dialog.getByRole('region', { name: 'Questions before planning' });
  await expect(questions.getByText('Search patients or doctors?')).toBeVisible({ timeout: 30_000 });
  await questions.getByRole('button', { name: 'Patients', exact: true }).click();
  await questions.getByRole('button', { name: 'Plan with these answers' }).click();

  await expect(dialog.getByRole('listitem', { name: /New task T002/ })).toBeVisible({
    timeout: 30_000,
  });
  const runs = fakeLog(projectDir).filter((entry) => entry.kind === 'headless');
  // Other headless runs (a commit message, say) may sit between the two, so only these are checked.
  expect(runs[0]?.answers).toEqual([]);
  expect(runs.map((entry) => entry.answers)).toContainEqual(['Patients']);
  await dialog.getByRole('button', { name: 'Add 1 task to board' }).click();
  await expect(dialog.getByText('Added T002 to the board.')).toBeVisible();
  expect(statusOf(projectDir, 'T002')).toBe('todo');
});

test('picks up a project in progress, then carries on from the half-done task', async () => {
  test.setTimeout(150_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  write(
    projectDir,
    '.fake-relay.json',
    JSON.stringify({
      proposal: {
        summary: 'Login is built and search is half done.',
        add: [
          {
            id: 'T001',
            title: 'Login',
            status: 'done',
            acceptance: ['Signs in with a password'],
            handoff: { done: 'src/auth.js, covered by auth.test.js.' },
          },
          {
            id: 'T002',
            title: 'Search',
            depends: ['T001'],
            estimate: 60000,
            handoff: { done: 'The search API.', next: 'Build the search page.' },
          },
          { id: 'T003', title: 'Export', depends: ['T002'], estimate: 40000 },
        ],
        change: [],
        split: [],
        remove: [],
      },
    }),
  );
  await openWorkspace(launched);
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await page.getByRole('button', { name: 'Plan the rest with AI' }).click();

  const dialog = page.getByRole('dialog', { name: 'Pick up a project in progress' });
  const plan = dialog.getByRole('button', { name: 'Plan the rest' });
  await expect(plan).toBeEnabled({ timeout: 15_000 });
  await plan.click();
  await expect(
    dialog.getByRole('img', { name: 'Where the project stands' }),
  ).toHaveAccessibleDescription('1 finished, 1 half done, 1 to do', { timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Apply 3 changes' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole('list', { name: 'Relay track' })).toBeVisible();
  await expect(page.getByText('1 of 3 done')).toBeVisible();
  expect(statusOf(projectDir, 'T001')).toBe('done');
  expect(existsSync(join(projectDir, 'docs/tasks/RELAY.md'))).toBe(true);
  expect(readFileSync(join(projectDir, 'docs/tasks/handoffs/T002.md'), 'utf-8')).toContain(
    'Build the search page.',
  );

  await page.getByRole('button', { name: 'Run relay' }).first().click();
  await expect.poll(() => statusOf(projectDir, 'T003'), { timeout: 90_000 }).toBe('done');
  const launches = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  // The finished task needs no session; the half-done one is told to build on its handoff.
  expect(launches).toHaveLength(2);
  expect(launches[0]).toContain('task T002');
  expect(launches[0]).toContain('already records work');
  expect(launches[1]).toContain('task T003');
});

test('plans parts with no budget, journals each session, and redoes a part with what it learned', async () => {
  test.setTimeout(240_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  write(
    projectDir,
    '.fake-relay.json',
    JSON.stringify({
      proposal: {
        summary: 'One part in one milestone.',
        plan: { title: 'Patient search', goal: 'Find a patient fast.' },
        milestones: [{ id: 'M001', title: 'First cut' }],
        questions: [{ title: 'Fuzzy or exact?' }],
        add: [
          {
            id: 'T001',
            title: 'Search index',
            milestone: 'M001',
            context: 'Ten thousand patients.',
            acceptance: ['Finds by name'],
          },
        ],
      },
    }),
  );
  const projectId = await openWorkspace(launched);
  const planned = await page.evaluate(
    (id) =>
      (window as unknown as { runova: RelayApi }).runova.relay.decompose({
        requestId: 'e2e-plan',
        projectId: id,
        request: 'Patient search',
        mode: 'plan',
      }),
    projectId,
  );
  expect(planned.ok, planned.error).toBe(true);
  await page.evaluate(
    ({ id, proposal }) =>
      (window as unknown as { runova: RelayApi }).runova.relay.applyProposal(id, proposal, {
        mode: 'plan',
      }),
    { id: projectId, proposal: planned.proposal },
  );
  const tasks = join(projectDir, 'docs', 'tasks');
  expect(readFileSync(join(tasks, 'PLAN.md'), 'utf-8')).toContain('mode: plan');
  expect(existsSync(join(tasks, 'milestones', 'M001-first-cut.md'))).toBe(true);
  expect(existsSync(join(tasks, 'questions', 'Q001-fuzzy-or-exact.md'))).toBe(true);

  await startRelay(page, { projectId, trigger: { kind: 'now' } });
  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 90_000 }).toBe('done');
  const first = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'));
  expect(first).toHaveLength(1);
  // Plan mode has no budget, and the session reads the plan first.
  expect(first[0]).toMatch(/no context limit/);
  expect(first[0]).toContain('docs/tasks/PLAN.md');
  await expect
    .poll(() => existsSync(join(tasks, 'journal', 'T001.md')), { timeout: 30_000 })
    .toBe(true);
  expect(readFileSync(join(tasks, 'journal', 'T001.md'), 'utf-8')).toMatch(/session 1/);
  await expect.poll(async () => (await runsOf(page, projectId))[0]?.status).toBe('done');

  const redo = await page.evaluate(
    (id) =>
      (window as unknown as { runova: RelayApi }).runova.relay.redo({
        projectId: id,
        taskIds: ['T001'],
        agent: null,
        keepLearnings: true,
        start: true,
      }),
    projectId,
  );
  expect(redo, redo.error).toMatchObject({ redone: ['T001'], started: true });
  expect(existsSync(join(tasks, 'handoffs', 'archive', 'T001-attempt-1.md'))).toBe(true);
  await expect
    .poll(() => launched?.claudeLaunches().filter((line) => line.includes('Runova Relay')).length)
    .toBe(2);
  const second = launched.claudeLaunches().filter((line) => line.includes('Runova Relay'))[1];
  expect(second).toContain('docs/tasks/handoffs/archive/T001-attempt-1.md');
  await expect.poll(() => statusOf(projectDir, 'T001'), { timeout: 90_000 }).toBe('done');
  const task = readdirSync(tasks).find((name) => name.startsWith('T001-')) ?? '';
  expect(readFileSync(join(tasks, task), 'utf-8')).toContain('attempt: 2');
});

test('manages the plan by hand: views, a new task, an edit and a workaround that can go', async () => {
  test.setTimeout(180_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Board columns', []]]);
  write(
    projectDir,
    'docs/tasks/workarounds/W001-pin-the-parser.md',
    [
      '---',
      'id: W001',
      'title: Pin the parser',
      'status: open',
      'revisitBy: 2026-01-01',
      '---',
      '',
      '## What we did',
      '',
      'Pinned the YAML parser.',
      '',
      '## Proper fix',
      '',
      'Unpin it.',
      '',
    ].join('\n'),
  );
  await openWorkspace(launched);
  await openTasksTab(page);
  await page.getByRole('button', { name: 'Open the board' }).click();
  const views = page.getByRole('tablist', { name: 'Board views' });
  await expect(views).toBeVisible();

  await page.getByRole('button', { name: 'New task' }).click();
  const create = page.getByRole('dialog', { name: 'New task' });
  await create.getByRole('textbox', { name: 'Title' }).fill('Export to CSV');
  await create.getByRole('combobox', { name: 'Priority' }).click();
  await page.getByRole('option', { name: 'P1 High', exact: true }).click();
  await create.getByRole('button', { name: 'Add task' }).click();
  await expect(create).toBeHidden();
  const tasks = join(projectDir, 'docs', 'tasks');
  await expect
    .poll(() => existsSync(join(tasks, 'T002-export-to-csv.md')), { timeout: 15_000 })
    .toBe(true);
  expect(readFileSync(join(tasks, 'T002-export-to-csv.md'), 'utf-8')).toContain('priority: p1');

  const sheet = page.getByRole('complementary', { name: 'T002 details' });
  await sheet.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit T002' });
  await edit.getByRole('combobox', { name: 'Size' }).click();
  await page.getByRole('option', { name: 'L', exact: true }).click();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect
    .poll(() => readFileSync(join(tasks, 'T002-export-to-csv.md'), 'utf-8'), { timeout: 15_000 })
    .toContain('size: l');

  await views.getByRole('tab', { name: 'List' }).click();
  await expect(page.getByRole('table')).toContainText('Export to CSV');

  await views.getByRole('tab', { name: 'Records' }).click();
  await page.getByRole('tab', { name: /Workarounds \(1\)/ }).click();
  const row = page.getByRole('listitem', { name: 'W001 Pin the parser' });
  await expect(row).toContainText('Due for a look');
  await row.getByRole('button', { name: 'Fix with AI' }).click();
  await expect
    .poll(() => readdirSync(tasks).some((name) => name.startsWith('T003-remove-workaround-w001')), {
      timeout: 15_000,
    })
    .toBe(true);

  await views.getByRole('tab', { name: 'Overview' }).click();
  await expect(page.getByRole('region', { name: 'Workarounds and risks' })).toContainText('W001');
});

test('commits each change to the plan on its own, and leaves other staged work alone', async () => {
  test.setTimeout(150_000);
  launched = await launchRelayApp();
  const { page, projectDir } = launched;
  seedTasks(projectDir, [['T001', 'Board columns', []]]);
  initGitRepo(launched);
  const git = (args: string[]): string =>
    execFileSync('git', ['-C', projectDir, ...args], { encoding: 'utf-8' });
  git(['config', 'user.name', 'e2e']);
  git(['config', 'user.email', 'e2e@example.com']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['add', 'feature.txt']);
  await openWorkspace(launched);
  await openTasksTab(page);
  await page.getByRole('button', { name: 'Open the board' }).click();

  await page.getByRole('button', { name: 'New task' }).click();
  const create = page.getByRole('dialog', { name: 'New task' });
  await create.getByRole('textbox', { name: 'Title' }).fill('Export to CSV');
  await create.getByRole('button', { name: 'Add task' }).click();

  await expect
    .poll(() => git(['log', '-1', '--format=%s']).trim(), { timeout: 60_000 })
    .toBe('docs(tasks): add T002');
  const committed = git(['show', '--name-only', '--format=', 'HEAD']).trim().split('\n').sort();
  expect(committed).toEqual(['docs/tasks/STATUS.md', 'docs/tasks/T002-export-to-csv.md']);
  // The file the person had staged is still staged and was not committed.
  expect(git(['diff', '--cached', '--name-only']).trim()).toBe('feature.txt');
});
