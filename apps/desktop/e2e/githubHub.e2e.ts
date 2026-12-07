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
    // Review requests: the search for pull requests waiting on the user, one of them in detail,
    // its diff from GitHub and the review the user posts on it.
    {
      match: ['repos/acme/app/pulls/21/reviews', '--input'],
      stdout: json({ id: 1, html_url: 'https://github.com/acme/app/pull/21#pullrequestreview-1' }),
    },
    {
      match: ['review-requested:@me'],
      stdout: json({
        data: {
          viewer: { login: 'me' },
          search: {
            nodes: [
              {
                number: 21,
                title: 'Add the login page',
                url: 'https://github.com/acme/app/pull/21',
                state: 'OPEN',
                isDraft: false,
                createdAt: hoursAgo(26),
                updatedAt: hoursAgo(3),
                author: { login: 'sara' },
                headRefName: 'feature/login',
                baseRefName: 'master',
                reviewDecision: 'REVIEW_REQUIRED',
                additions: 3,
                deletions: 1,
                comments: { totalCount: 0 },
                labels: { nodes: [] },
                repository: { nameWithOwner: 'acme/app' },
                reviewRequests: {
                  nodes: [{ requestedReviewer: { __typename: 'User', login: 'me' } }],
                },
              },
            ],
          },
        },
      }),
    },
    {
      match: ['reviewed-by:@me'],
      stdout: json({ data: { viewer: { login: 'me' }, search: { nodes: [] } } }),
    },
    {
      match: ['pullRequest(number'],
      stdout: json({
        data: {
          repository: {
            pullRequest: {
              number: 21,
              title: 'Add the login page',
              url: 'https://github.com/acme/app/pull/21',
              body: 'Adds the **login** page.',
              state: 'OPEN',
              isDraft: false,
              createdAt: hoursAgo(26),
              updatedAt: hoursAgo(3),
              author: { login: 'sara' },
              headRefName: 'feature/login',
              baseRefName: 'master',
              headRefOid: 'abc1234def5678',
              additions: 3,
              deletions: 1,
              changedFiles: 2,
              reviewDecision: 'REVIEW_REQUIRED',
              viewerLatestReview: null,
              commits: {
                totalCount: 1,
                nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }],
              },
              files: {
                nodes: [
                  { path: 'src/login.ts', additions: 2, deletions: 1, changeType: 'MODIFIED' },
                  { path: 'src/login.css', additions: 1, deletions: 0, changeType: 'ADDED' },
                ],
              },
            },
          },
        },
      }),
    },
    {
      match: ['pr', 'diff', '21', '-R', 'acme/app'],
      stdout: [
        'diff --git a/src/login.ts b/src/login.ts',
        '--- a/src/login.ts',
        '+++ b/src/login.ts',
        '@@ -1,2 +1,3 @@',
        ' export function login(user, password) {',
        '-  return check(user, password);',
        '+  console.log(password);',
        '+  return check(user, password);',
        'diff --git a/src/login.css b/src/login.css',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/login.css',
        '@@ -0,0 +1 @@',
        '+.old { color: red; }',
        '',
      ].join('\n'),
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

  // Maximize fills the window, and restore brings back the normal size.
  const normal = await dialog.boundingBox();
  const viewport =
    page.viewportSize() ??
    (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  await dialog.getByRole('button', { name: 'Maximize' }).click();
  await expect
    .poll(async () => (await dialog.boundingBox())?.height ?? 0)
    .toBeGreaterThan(viewport.height - 24);
  await expect
    .poll(async () => (await dialog.boundingBox())?.width ?? 0)
    .toBeGreaterThan(viewport.width - 24);
  await dialog.getByRole('button', { name: 'Restore size' }).click();
  await expect.poll(async () => (await dialog.boundingBox())?.height).toBe(normal?.height);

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

  // Closed and opened again, it comes back to that section, also after the window reloads.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Open the GitHub view' }).click();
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

test("review requests: a coworker's pull request, reviewed with AI and posted as one review", async () => {
  test.setTimeout(180_000);
  launched = await launchApp({
    env: installFakeGh(),
    claudeScript: join(__dirname, 'fixtures', 'fakeReviewClaude.cjs'),
  });
  const { page, projectDir } = launched;
  initGitRepo(launched);
  execSync('git remote add origin https://github.com/acme/app.git', { cwd: projectDir });
  await openWorkspace(launched);

  await page.getByRole('button', { name: 'Open the GitHub view' }).click();
  const dialog = page.getByRole('dialog', { name: 'GitHub' });
  const rail = dialog.getByRole('tablist', { name: 'Sections' });
  // The rail counts what waits on the user, whatever branch is checked out.
  await expect(rail.getByRole('tab', { name: /^Reviews/ })).toContainText('1', { timeout: 30_000 });
  await rail.getByRole('tab', { name: /^Reviews/ }).click();

  const list = dialog.getByRole('listbox', { name: 'Review requests' });
  await expect(list.getByRole('option', { name: /Add the login page/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const pane = dialog.getByRole('region', { name: 'Add the login page' });
  await expect(pane.getByText('Checks passing')).toBeVisible({ timeout: 30_000 });

  // The AI review: pick the CLI, keep every default, start it.
  await pane.getByRole('button', { name: 'Review with AI' }).click();
  const setup = page.getByRole('dialog', { name: /Review #21 with AI/ });
  await setup.getByRole('radio', { name: /Claude Code/ }).click();
  while (await setup.getByRole('button', { name: /Continue/ }).isVisible()) {
    await setup.getByRole('button', { name: /Continue/ }).click();
  }
  await setup.getByRole('button', { name: /Start review/ }).click();

  // Triage: the line finding is valid, the other one is not.
  const lineFinding = pane.getByRole('article', { name: /Password is logged/ });
  await expect(lineFinding).toBeVisible({ timeout: 60_000 });
  await expect(lineFinding.getByText('Inline')).toBeVisible();
  await expect(
    pane.getByRole('article', { name: /Unused class/ }).getByText('In summary'),
  ).toBeVisible();
  await lineFinding.getByRole('button', { name: 'Valid' }).click();
  await pane
    .getByRole('article', { name: /Unused class/ })
    .getByRole('button', { name: 'Dismiss' })
    .click();

  // One review on GitHub, asking for changes.
  await pane.getByRole('button', { name: 'Request changes' }).click();
  await pane.getByRole('button', { name: /Post review/ }).click();
  await expect(pane.getByText('Review posted')).toBeVisible({ timeout: 30_000 });
  await expect(pane.getByText(/1 line comment/)).toBeVisible();
});
