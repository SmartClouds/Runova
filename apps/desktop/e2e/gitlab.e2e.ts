import { exec, execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import {
  type FakeGitlab,
  GITLAB_TOKEN,
  PROJECT_PATH,
  startFakeGitlab,
} from '../src/test/main/fakeGitlab';
import { createBareRepo, gitHttpBackend } from '../src/test/main/gitHttpBackend';
import { createProject, initGitRepo, type LaunchedApp, launchApp } from './app';

/**
 * A project on a self-hosted GitLab (E137) in the real app, from connecting the server to a merged
 * merge request. The GitLab is a fake on loopback, but git is real on both ends: what the app
 * pushes arrives in a bare repository that only lets the token in.
 */

let launched: LaunchedApp | undefined;
let gitlab: FakeGitlab | undefined;
let gitRoot: string | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await gitlab?.close();
  gitlab = undefined;
  if (gitRoot) rmSync(gitRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  gitRoot = undefined;
});

/** Every file under `dir` that holds the token as it was typed. Locked files are skipped. */
function filesWithToken(dir: string): string[] {
  const needles = [Buffer.from(GITLAB_TOKEN, 'utf-8'), Buffer.from(GITLAB_TOKEN, 'utf16le')];
  const found: string[] = [];
  const walk = (current: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(current);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(current, name);
      try {
        if (statSync(full).isDirectory()) walk(full);
        else {
          const bytes = readFileSync(full);
          if (needles.some((needle) => bytes.includes(needle))) found.push(full);
        }
      } catch {
        // In use by the app.
      }
    }
  };
  walk(dir);
  return found;
}

test('publishes to a self-hosted GitLab, then works on its merge request, issues and pipelines', async () => {
  test.setTimeout(420_000);
  gitRoot = mkdtempSync(join(tmpdir(), 'runova-e2e-gitlab-'));
  const bare = createBareRepo(gitRoot, PROJECT_PATH);
  gitlab = await startFakeGitlab({ git: gitHttpBackend({ root: gitRoot, token: GITLAB_TOKEN }) });
  const server = gitlab;
  launched = await launchApp({});
  const { page, projectDir } = launched;
  initGitRepo(launched);
  const projectId = await createProject(launched);

  // Connect the server from the publish dialog, which then offers it.
  await page.evaluate((id) => {
    window.location.hash = `#/projects/${id}?tab=git`;
  }, projectId);
  // A project made through IPC is not in the cached list yet.
  await page.reload();
  // The loading screen of a cold start covers the page for a while.
  await page.getByRole('button', { name: 'Publish', exact: true }).click({ timeout: 90_000 });
  const wizard = page.getByRole('dialog', { name: 'Publish this project' });
  await wizard.getByRole('button', { name: 'Add a GitLab server' }).click();
  const connect = page.getByRole('dialog', { name: 'Connect GitLab' });
  await connect.getByRole('radio', { name: /Your own server/ }).click();
  await connect.getByLabel('Server address').fill(server.url);
  await connect.getByLabel('Access token').fill(GITLAB_TOKEN);
  await connect.getByRole('button', { name: 'Check token' }).click();
  await expect(connect.getByText('Me Myself')).toBeVisible();
  await connect.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(connect).toBeHidden();

  // Publish into the group: the push goes out over HTTP with the saved token.
  const host = server.url.replace('http://', '');
  await expect(wizard.getByRole('radio', { name: new RegExp(host) })).toBeChecked();
  await wizard.getByRole('combobox', { name: 'Group' }).click();
  await page.getByRole('option', { name: /Team \/ Sub/ }).click();
  await wizard.getByRole('textbox', { name: 'Project name' }).fill('app');
  await wizard.getByRole('button', { name: 'Check' }).click();
  await expect(wizard.getByText(`${PROJECT_PATH} exists`)).toBeVisible();
  await wizard.getByRole('button', { name: 'Connect and push' }).click();
  await expect(wizard.getByRole('button', { name: 'Open the project on GitLab' })).toBeVisible({
    timeout: 60_000,
  });
  const branch = execSync('git branch --show-current', { cwd: projectDir }).toString().trim();
  const pushed = execFileSync('git', ['-C', bare, 'rev-parse', branch]).toString().trim();
  expect(pushed).toBe(execSync('git rev-parse HEAD', { cwd: projectDir }).toString().trim());
  expect(readFileSync(join(projectDir, '.git', 'config'), 'utf-8')).not.toContain(GITLAB_TOKEN);
  await wizard.getByRole('button', { name: 'Done' }).click();

  // On the branch that has a merge request, the panel shows it in GitLab's words.
  // Never the sync kind here: the server this pushes to runs in this process.
  await promisify(exec)('git checkout -b perf/start && git push -u origin perf/start', {
    cwd: projectDir,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...pushEnv() },
    timeout: 60_000,
  });
  await page.evaluate((id) => {
    window.location.hash = `#/workspace/${id}`;
  }, projectId);
  await page.getByRole('button', { name: 'Open the GitLab view' }).click({ timeout: 60_000 });
  const hub = page.getByRole('dialog', { name: 'GitLab' });
  await expect(hub.getByText('Agents that ship')).toBeVisible();
  await expect(hub.getByText('Faster start').first()).toBeVisible();

  // Issues: file one, and it is there on the server.
  await hub.getByRole('tab', { name: /Issues/ }).click();
  await expect(hub.getByText('Crash on start')).toBeVisible();
  await hub.getByRole('button', { name: 'New issue' }).click();
  const form = hub.getByRole('form', { name: 'New issue' });
  await form.getByRole('textbox', { name: 'Title' }).fill('Login loops');
  await form.getByRole('button', { name: 'Create issue' }).click();
  await expect(form).toBeHidden();
  expect(server.state.issues[0].title).toBe('Login loops');

  // Pipelines: the jobs by stage, the failed one open on its log, then a retry.
  await hub.getByRole('tab', { name: /Pipelines/ }).click();
  const jobs = hub.getByRole('region', { name: 'Jobs' });
  await expect(jobs.getByRole('heading', { name: 'deploy' })).toBeVisible();
  await expect(jobs.getByText('ERROR: Job failed: exit code 1')).toBeVisible();
  await hub.getByRole('button', { name: 'Re-run jobs' }).click();
  await page.getByRole('menuitem', { name: /Retry failed jobs/ }).click();
  await page
    .getByRole('dialog', { name: /Retry failed jobs/ })
    .getByRole('button', { name: /^Re-run/ })
    .click();
  await expect.poll(() => server.state.pipelines[0].status).toBe('running');

  // The to-do list empties on the server too.
  await hub.getByRole('tab', { name: /To-Do list/ }).click();
  await hub.getByRole('button', { name: 'Mark as done' }).click();
  await expect(hub.getByText('All caught up')).toBeVisible();
  expect(server.state.todos[0].state).toBe('done');

  // Answer the open thread, then merge the way the project prefers.
  await hub.getByRole('tab', { name: /Merge requests/ }).click();
  await expect(hub.getByText('Is this still needed?')).toBeVisible();
  await hub.getByRole('button', { name: /^Resolve/ }).click();
  const thread = () => server.state.discussions[8][0].notes as { resolved?: boolean }[];
  await expect.poll(() => thread()[0].resolved).toBe(true);
  await hub.getByRole('checkbox', { name: /Delete perf\/start here and on GitLab/ }).uncheck();
  await hub.getByRole('button', { name: 'Create a merge commit' }).click();
  await page
    .getByRole('dialog', { name: /Create a merge commit !8/ })
    .getByRole('button', { name: 'Create a merge commit' })
    .click();
  await expect(page.getByText('Merged !8 into main').first()).toBeVisible();
  expect(server.state.mergeRequests[0].state).toBe('merged');

  // The token is on disk only sealed, and GitLab never saw it anywhere but in its header.
  expect(filesWithToken(launched.root)).toEqual([]);
  expect(server.requests.some((one) => one.query.toString().includes(GITLAB_TOKEN))).toBe(false);
});

/** The test's own push signs in the way a person's credential manager would. */
function pushEnv(): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: `!f() { echo username=oauth2; echo password=${GITLAB_TOKEN}; }; f`,
  };
}
