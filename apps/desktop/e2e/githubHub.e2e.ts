import { execSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { initGitRepo, type LaunchedApp, launchApp, openWorkspace } from './app';

/**
 * The GitHub view of the source control panel in the real app: opened from the branch bar, it
 * reads the repository through gh in the main process and walks through every section. gh is
 * the website shots' fake (fixtures/websiteShotsFakeCli.cjs), which answers from a JSON file, so
 * the test never reaches GitHub.
 */

let launched: LaunchedApp | undefined;
let fakeRoot: string | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (fakeRoot) rmSync(fakeRoot, { recursive: true, force: true });
  fakeRoot = undefined;
});

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;
const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();

const REPOSITORY = {
  nameWithOwner: 'acme/app',
  url: 'https://github.com/acme/app',
  description: 'Agents that ship',
  homepageUrl: 'https://acme.dev',
  isPrivate: false,
  isFork: false,
  isArchived: false,
  pushedAt: hoursAgo(1),
  defaultBranchRef: { name: 'master' },
  stargazerCount: 1234,
  forkCount: 56,
  watchers: { totalCount: 7 },
  issues: { totalCount: 1 },
  pullRequests: { totalCount: 1 },
  licenseInfo: { spdxId: 'MIT', name: 'MIT License' },
  repositoryTopics: { nodes: [{ topic: { name: 'electron' } }] },
  languages: {
    totalSize: 100,
    edges: [{ size: 80, node: { name: 'TypeScript', color: '#3178c6' } }],
  },
  latestRelease: {
    name: 'Winter',
    tagName: 'v4.6.0',
    publishedAt: hoursAgo(48),
    url: 'https://github.com/acme/app/releases/tag/v4.6.0',
  },
};

const LABELS = { nodes: [{ name: 'bug', color: 'd73a4a' }] };

/** gh's answers, first match wins: each GraphQL query is told apart by a field only it asks for. */
function ghAnswers(): { match: string[]; stdout: string; exitCode?: number }[] {
  return [
    { match: ['--version'], stdout: 'gh version 2.62.0 (2024-11-14)\n' },
    { match: ['stargazerCount'], stdout: json({ data: { repository: REPOSITORY } }) },
    {
      match: ['contributors?per_page'],
      stdout: json([{ login: 'ada', contributions: 120 }]),
    },
    {
      match: ['pullRequests(first'],
      stdout: json({
        data: {
          repository: {
            pullRequests: {
              nodes: [
                {
                  number: 8,
                  title: 'Faster start',
                  url: 'https://github.com/acme/app/pull/8',
                  state: 'OPEN',
                  isDraft: false,
                  updatedAt: hoursAgo(2),
                  author: { login: 'lin' },
                  headRefName: 'perf/start',
                  baseRefName: 'master',
                  reviewDecision: 'APPROVED',
                  additions: 40,
                  deletions: 3,
                  comments: { totalCount: 1 },
                  labels: { nodes: [] },
                  repository: { nameWithOwner: 'acme/app' },
                },
              ],
            },
          },
        },
      }),
    },
    {
      match: ['issues(first'],
      stdout: json({
        data: {
          repository: {
            issues: {
              nodes: [
                {
                  number: 30,
                  title: 'Crash on start',
                  url: 'https://github.com/acme/app/issues/30',
                  state: 'OPEN',
                  updatedAt: hoursAgo(5),
                  author: { login: 'lin' },
                  comments: { totalCount: 2 },
                  labels: LABELS,
                  assignees: { nodes: [{ login: 'ada' }] },
                  repository: { nameWithOwner: 'acme/app' },
                },
              ],
            },
          },
        },
      }),
    },
    {
      match: ['releases(first'],
      stdout: json({
        data: {
          repository: {
            releases: {
              nodes: [
                {
                  name: 'Winter',
                  tagName: 'v4.6.0',
                  url: 'https://github.com/acme/app/releases/tag/v4.6.0',
                  isLatest: true,
                  isDraft: false,
                  isPrerelease: false,
                  publishedAt: hoursAgo(48),
                  createdAt: hoursAgo(48),
                },
              ],
            },
          },
        },
      }),
    },
    {
      match: ['release(tagName'],
      stdout: json({
        data: {
          repository: {
            release: {
              name: 'Winter',
              tagName: 'v4.6.0',
              url: 'https://github.com/acme/app/releases/tag/v4.6.0',
              author: { login: 'ada' },
              description: '## Highlights\n\n- Starts twice as fast',
              isDraft: false,
              isPrerelease: false,
              publishedAt: hoursAgo(48),
              releaseAssets: {
                nodes: [
                  {
                    name: 'app-setup.exe',
                    size: 5_242_880,
                    downloadCount: 321,
                    downloadUrl:
                      'https://github.com/acme/app/releases/download/v4.6.0/app-setup.exe',
                  },
                ],
              },
            },
          },
        },
      }),
    },
    // Filing an issue: the REST call with the title as a raw field.
    {
      match: ['repos/acme/app/issues', 'title=Login loops'],
      stdout: json({ number: 31, html_url: 'https://github.com/acme/app/issues/31' }),
    },
    {
      match: ['notifications?per_page'],
      stdout: json([
        {
          id: '1',
          unread: true,
          reason: 'review_requested',
          updated_at: hoursAgo(1),
          subject: { title: 'Faster start', type: 'PullRequest', url: null },
          repository: { full_name: 'acme/app', html_url: 'https://github.com/acme/app' },
        },
      ]),
    },
  ];
}

/**
 * A fake gh first on PATH. execFile cannot start a .cmd on Windows, so there the script is
 * compiled into gh.exe with bun, the way the website shots do it.
 */
function installFakeGh(): Record<string, string> {
  fakeRoot = mkdtempSync(join(tmpdir(), 'runova-e2e-gh-'));
  const bin = join(fakeRoot, 'bin');
  mkdirSync(bin, { recursive: true });
  const data = join(fakeRoot, 'fake-cli.json');
  writeFileSync(data, JSON.stringify({ gh: ghAnswers() }));
  const script = join(__dirname, 'fixtures', 'websiteShotsFakeCli.cjs');
  if (process.platform === 'win32') {
    execSync(`bun build --compile "${script}" --outfile "${join(bin, 'gh.exe')}"`, {
      stdio: 'ignore',
    });
  } else {
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec node "${script}" gh "$@"\n`);
    chmodSync(join(bin, 'gh'), 0o755);
  }
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  return {
    SHOTS_FAKE_CLI_DATA: data,
    [pathKey]: `${bin}${delimiter}${process.env[pathKey] ?? ''}`,
  };
}

test('the GitHub view opens from the branch bar and walks every section', async () => {
  test.setTimeout(180_000);
  launched = await launchApp({ env: installFakeGh() });
  const { page, projectDir } = launched;
  initGitRepo(launched);
  execSync('git remote add origin https://github.com/acme/app.git', { cwd: projectDir });
  await openWorkspace(launched);

  await page.getByRole('button', { name: 'Open the GitHub view' }).click();
  const dialog = page.getByRole('dialog', { name: 'GitHub' });
  await expect(dialog).toBeVisible();

  // Overview: the repository at a glance, read through gh.
  await expect(dialog.getByText('Agents that ship')).toBeVisible({ timeout: 30_000 });
  const stats = dialog.getByRole('list', { name: 'Repository stats' });
  await expect(stats.getByText('1.2k')).toBeVisible();
  await expect(
    dialog.getByRole('list', { name: 'Languages' }).getByText('TypeScript'),
  ).toBeVisible();

  // Pull requests, from the stat tile.
  await stats.getByRole('button', { name: /1 open pull request/ }).click();
  await expect(dialog.getByRole('tab', { name: /Pull requests/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await dialog.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(
    dialog.getByRole('list', { name: 'Pull requests' }).getByText('Faster start'),
  ).toBeVisible();

  // Issues: the list, then filing one through the REST call.
  await dialog.getByRole('tab', { name: /Issues/ }).click();
  const issues = dialog.getByRole('list', { name: 'Issues' });
  await expect(issues.getByText('Crash on start')).toBeVisible();
  await dialog.getByRole('button', { name: 'New issue' }).click();
  const form = dialog.getByRole('form', { name: 'New issue' });
  await form.getByRole('textbox', { name: 'Title' }).fill('Login loops');
  await form.getByRole('button', { name: 'Create issue' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText('Issue #31 filed.')).toBeVisible();

  // Releases: notes and assets of the latest one.
  await dialog.getByRole('tab', { name: /Releases/ }).click();
  await expect(dialog.getByRole('heading', { name: 'Highlights' })).toBeVisible();
  await expect(
    dialog.getByRole('list', { name: 'Assets' }).getByText('app-setup.exe'),
  ).toBeVisible();

  // Notifications: this repository's.
  await dialog.getByRole('tab', { name: /Notifications/ }).click();
  await expect(
    dialog.getByRole('list', { name: 'Notifications' }).getByText('Faster start'),
  ).toBeVisible();

  // Actions sits in the rail too, keyboard reachable from the section above it.
  await dialog.getByRole('tab', { name: /Releases/ }).focus();
  await page.keyboard.press('ArrowUp');
  await expect(dialog.getByRole('tab', { name: /Actions/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('the GitHub view works on the local repository too', async () => {
  test.setTimeout(240_000);
  launched = await launchApp({ env: installFakeGh() });
  const { page, projectDir } = launched;
  initGitRepo(launched);
  execSync('git remote add origin https://github.com/acme/app.git', { cwd: projectDir });
  const currentBranch = (): string =>
    execSync('git branch --show-current', { cwd: projectDir }).toString().trim();
  const firstBranch = currentBranch();
  await openWorkspace(launched);

  // Changes, straight from the panel's section header: the new file with its diff beside it.
  await page.getByRole('button', { name: 'Open Changes in a larger view' }).click();
  const dialog = page.getByRole('dialog', { name: 'GitHub' });
  const rail = dialog.getByRole('tablist', { name: 'Sections' });
  await expect(rail.getByRole('tab', { name: /^Changes/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const files = dialog.getByRole('listbox', { name: 'Changed files' });
  await expect(files.getByRole('option', { name: /feature\.txt/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog.locator('.monaco-diff-editor')).toBeVisible({ timeout: 30_000 });

  // Commit it from the dialog.
  await dialog.getByRole('textbox', { name: 'Commit message' }).fill('feat: describe the change');
  await dialog.getByRole('button', { name: /^Stage all & commit/ }).click();
  await expect(dialog.getByText('Working tree clean')).toBeVisible({ timeout: 30_000 });

  // Commits: the new commit on top, with the file it added.
  await rail.getByRole('tab', { name: /^Commits/ }).click();
  await expect(
    dialog.getByRole('region', { name: 'Commit feat: describe the change' }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('list', { name: /^Files in / }).getByRole('button', { name: 'feature.txt' }),
  ).toBeVisible();

  // Branches: make one from the heading, then check the first one out again from its details.
  await rail.getByRole('tab', { name: /^Branches/ }).click();
  await dialog.getByRole('button', { name: 'New branch', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'New branch name' }).fill('spike');
  await page.keyboard.press('Enter');
  await expect.poll(currentBranch).toBe('spike');
  await dialog
    .getByRole('list', { name: 'Branches' })
    .getByRole('button', { name: new RegExp(`^${firstBranch}`) })
    .click();
  await dialog.getByRole('button', { name: `Check out ${firstBranch}`, exact: true }).click();
  await expect.poll(currentBranch).toBe(firstBranch);

  // Worktrees: none yet, with the way to make one.
  await rail.getByRole('tab', { name: /^Worktrees/ }).click();
  await expect(dialog.getByText('No worktrees yet')).toBeVisible();

  // Stashes: stash a change, look inside it, then pop it back.
  writeFileSync(join(projectDir, 'package.json'), '{ "version": "1.0.1" }\n');
  await expect(rail.getByRole('tab', { name: /^Changes/ })).toContainText('1', {
    timeout: 30_000,
  });
  await rail.getByRole('tab', { name: /^Stashes/ }).click();
  await expect(dialog.getByText('Nothing stashed')).toBeVisible();
  await dialog.getByRole('button', { name: 'Stash changes…' }).click();
  await page.getByRole('menuitem', { name: /Stash All \(--include-untracked\)/ }).click();
  await expect(dialog.getByRole('region', { name: 'Stash stash@{0}' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    dialog
      .getByRole('list', { name: 'Files in stash@{0}' })
      .getByRole('button', { name: 'package.json' }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Pop', exact: true }).click();
  await expect(dialog.getByText('Nothing stashed')).toBeVisible({ timeout: 30_000 });
  await expect(rail.getByRole('tab', { name: /^Changes/ })).toContainText('1');
});
