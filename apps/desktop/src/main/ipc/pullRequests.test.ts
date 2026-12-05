import type { PullRequestInfo } from '@runova/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MergePullRequestResult,
  PrActionResult,
  PullRequestStatus,
  RequestedReviewResult,
  SuggestGitTextResult,
  SuggestPullRequestTextResult,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import {
  expectChannelsCovered,
  invoke,
  loadIpc,
  useTempUserData,
} from '../../test/main/ipcHarness';

/**
 * The Pull request tab reads one status object and acts through a handful of channels. The gh
 * and git work lives in ../git/pullRequests (tested there), so these tests pin down what the
 * handlers add: which project folder is used, how a missing or signed-out gh is reported, the
 * branch facts the tab decides its state from, and that failures come back as values.
 */

const userData = useTempUserData();
expectChannelsCovered(IPC.pullRequests);

const prs = vi.hoisted(() => ({
  readBranchPullRequest: vi.fn(),
  commentOnPullRequest: vi.fn(),
  replyToReviewThread: vi.fn(),
  setReviewThreadResolved: vi.fn(),
  markPullRequestReady: vi.fn(),
  mergePullRequest: vi.fn(),
  cleanupAfterMerge: vi.fn(),
  readPullRequestDiff: vi.fn(),
}));
vi.mock('../git/pullRequests', () => prs);

const env = vi.hoisted(() => ({
  ghAvailable: true,
  branch: 'feature',
  defaultBranch: 'master' as string | null,
  upstream: 'origin/feature' as string | null,
  ahead: '2',
  porcelain: '',
  github: { owner: 'acme', repo: 'app' } as { owner: string; repo: string } | null,
  gitCalls: [] as string[][],
}));

vi.mock('../git/githubCli', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/githubCli')>()),
  isGhCliAvailable: async () => env.ghAvailable,
}));

vi.mock('../git/plumbing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../git/plumbing')>();
  const git = async (_cwd: string, args: string[]): Promise<string> => {
    env.gitCalls.push(args);
    if (args[0] === 'status') return env.porcelain;
    if (args[0] === 'rev-list') return `${env.ahead}\n`;
    if (args[0] === 'log') return 'feat: one\nfix: two\n';
    if (args[0] === 'diff') return ' 2 files changed\n';
    return '';
  };
  return {
    ...actual,
    git,
    gitOrNull: async (cwd: string, args: string[]) => {
      if (args.includes('@{upstream}')) return env.upstream ? `${env.upstream}\n` : null;
      return git(cwd, args);
    },
    currentBranch: async () => env.branch,
    primaryRemote: async () => 'origin',
    detectDefaultBranch: async () => env.defaultBranch,
  };
});

vi.mock('../pipelines/githubActions', () => ({
  githubRepoForFolder: async () => env.github,
}));

const watcher = vi.hoisted(() => ({ schedulePipelineCheck: vi.fn() }));
vi.mock('../pipelines/watcher', () => watcher);

const headless = vi.hoisted(() => ({
  runHeadlessCliPrompt: vi.fn(),
  cancelHeadlessPrompt: vi.fn(() => true),
}));
vi.mock('../cli/headlessPrompt', () => headless);

const PROJECT_ID = 'p1';
const FOLDER = 'C:/work/app';

const OPEN_PR = {
  number: 7,
  title: 'Add it',
  url: 'https://github.com/acme/app/pull/7',
  state: 'OPEN',
  isDraft: false,
  base: 'master',
  head: 'feature',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviewDecision: null,
  additions: 1,
  deletions: 0,
  checks: [],
  threads: [],
} satisfies PullRequestInfo;

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(env, {
    ghAvailable: true,
    branch: 'feature',
    defaultBranch: 'master',
    upstream: 'origin/feature',
    ahead: '2',
    porcelain: '',
    github: { owner: 'acme', repo: 'app' },
    gitCalls: [],
  });
  prs.readBranchPullRequest.mockResolvedValue(OPEN_PR);
  userData.writeData('projects.json', [
    {
      id: PROJECT_ID,
      name: 'App',
      folderPath: FOLDER,
      cliId: 'claude',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  await loadIpc(
    () => import('./pullRequests'),
    (module) => module.registerPullRequestHandlers(),
  );
});

describe('status', () => {
  const status = () => invoke<PullRequestStatus>(IPC.pullRequests.status, PROJECT_ID);

  it('reports the branch facts and its open PR', async () => {
    await expect(status()).resolves.toEqual({
      cliAvailable: true,
      authenticated: true,
      github: { owner: 'acme', repo: 'app' },
      branch: 'feature',
      defaultBranch: 'master',
      onDefaultBranch: false,
      ahead: 2,
      hasUpstream: true,
      dirty: false,
      pr: OPEN_PR,
    });
    expect(prs.readBranchPullRequest).toHaveBeenCalledWith(FOLDER, 'feature');
  });

  it('counts commits against the default branch before the first push', async () => {
    env.upstream = null;
    env.ahead = '3';
    const result = await status();
    expect(result).toMatchObject({ hasUpstream: false, ahead: 3 });
    expect(env.gitCalls).toContainEqual(['rev-list', '--count', 'origin/master..HEAD']);
  });

  it('flags uncommitted changes', async () => {
    env.porcelain = ' M a.ts\n';
    expect((await status()).dirty).toBe(true);
  });

  it('does not look for a PR on the default branch', async () => {
    env.branch = 'master';
    const result = await status();
    expect(result).toMatchObject({ onDefaultBranch: true, pr: null });
    expect(prs.readBranchPullRequest).not.toHaveBeenCalled();
  });

  it('says when gh is missing, without calling it', async () => {
    env.ghAvailable = false;
    expect(await status()).toMatchObject({ cliAvailable: false, pr: null });
    expect(prs.readBranchPullRequest).not.toHaveBeenCalled();
  });

  it('says when the repository is not on GitHub', async () => {
    env.github = null;
    expect(await status()).toMatchObject({ github: null, pr: null });
    expect(prs.readBranchPullRequest).not.toHaveBeenCalled();
  });

  it('tells a signed-out gh apart from other failures', async () => {
    prs.readBranchPullRequest.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        stderr: 'To get started with GitHub CLI, please run:  gh auth login',
      }),
    );
    expect(await status()).toMatchObject({ authenticated: false, pr: null });

    prs.readBranchPullRequest.mockRejectedValueOnce(
      Object.assign(new Error('x'), { stderr: 'HTTP 502: Bad gateway' }),
    );
    expect(await status()).toMatchObject({ authenticated: true, error: 'HTTP 502: Bad gateway' });
  });
});

describe('actions', () => {
  it('posts a comment in the project folder and reports failures as values', async () => {
    await expect(
      invoke<PrActionResult>(IPC.pullRequests.comment, {
        projectId: PROJECT_ID,
        number: 7,
        body: '@claude review',
      }),
    ).resolves.toEqual({ ok: true });
    expect(prs.commentOnPullRequest).toHaveBeenCalledWith(FOLDER, 7, '@claude review');

    prs.commentOnPullRequest.mockRejectedValueOnce(
      Object.assign(new Error('x'), { stderr: 'GraphQL: Resource not accessible' }),
    );
    await expect(
      invoke<PrActionResult>(IPC.pullRequests.comment, {
        projectId: PROJECT_ID,
        number: 7,
        body: 'hi',
      }),
    ).resolves.toEqual({ ok: false, error: 'GraphQL: Resource not accessible' });
  });

  it('replies to and resolves review threads', async () => {
    await invoke(IPC.pullRequests.replyThread, {
      projectId: PROJECT_ID,
      threadId: 'T',
      body: 'ok',
    });
    await invoke(IPC.pullRequests.resolveThread, {
      projectId: PROJECT_ID,
      threadId: 'T',
      resolved: true,
    });
    expect(prs.replyToReviewThread).toHaveBeenCalledWith('T', 'ok');
    expect(prs.setReviewThreadResolved).toHaveBeenCalledWith('T', true);
  });

  it('marks a draft ready', async () => {
    await invoke(IPC.pullRequests.markReady, PROJECT_ID, 7);
    expect(prs.markPullRequestReady).toHaveBeenCalledWith(FOLDER, 7);
  });

  it('merges and refreshes the pipelines afterwards', async () => {
    const result: MergePullRequestResult = {
      ok: true,
      merged: true,
      steps: [{ step: 'merge', ok: true, message: 'Merged' }],
    };
    prs.mergePullRequest.mockResolvedValue(result);
    await expect(
      invoke(IPC.pullRequests.merge, {
        projectId: PROJECT_ID,
        number: 7,
        base: 'master',
        head: 'feature',
        method: 'squash',
        cleanup: true,
      }),
    ).resolves.toEqual(result);
    expect(prs.mergePullRequest).toHaveBeenCalledWith(FOLDER, {
      number: 7,
      base: 'master',
      head: 'feature',
      method: 'squash',
      cleanup: true,
    });
    expect(watcher.schedulePipelineCheck).toHaveBeenCalledWith(PROJECT_ID);
  });

  it('rejects an unknown merge method before it reaches gh', async () => {
    const result = await invoke<MergePullRequestResult>(IPC.pullRequests.merge, {
      projectId: PROJECT_ID,
      number: 7,
      base: 'master',
      head: 'feature',
      method: 'admin --force',
      cleanup: true,
    });
    expect(result.ok).toBe(false);
    expect(prs.mergePullRequest).not.toHaveBeenCalled();
  });

  it('retries the cleanup on its own', async () => {
    prs.cleanupAfterMerge.mockResolvedValue([{ step: 'delete', ok: true, message: 'Deleted' }]);
    const result = await invoke<MergePullRequestResult>(IPC.pullRequests.cleanup, {
      projectId: PROJECT_ID,
      base: 'master',
      head: 'feature',
    });
    expect(result).toEqual({
      ok: true,
      merged: true,
      steps: [{ step: 'delete', ok: true, message: 'Deleted' }],
    });
    expect(prs.cleanupAfterMerge).toHaveBeenCalledWith(FOLDER, { base: 'master', head: 'feature' });
  });
});

describe('AI help', () => {
  it('writes the PR title and description from the branch commits', async () => {
    headless.runHeadlessCliPrompt.mockResolvedValue({
      ok: true,
      text: 'TITLE: Add it\nBODY:\nDoes a thing.',
      cliName: 'Claude Code',
    });
    const result = await invoke<SuggestPullRequestTextResult>(
      IPC.pullRequests.suggestText,
      PROJECT_ID,
      'req-1',
      'master',
    );
    expect(result).toEqual({
      ok: true,
      title: 'Add it',
      body: 'Does a thing.',
      cliName: 'Claude Code',
    });
    const [prompt, cwd, options] = headless.runHeadlessCliPrompt.mock.calls[0] ?? [];
    expect(prompt).toContain('- feat: one');
    expect(prompt).toContain('2 files changed');
    expect(cwd).toBe(FOLDER);
    expect(options).toMatchObject({ requestId: 'req-1', preferredCliId: 'claude' });
    expect(env.gitCalls).toContainEqual(['log', '--format=%s', 'origin/master..HEAD']);
  });

  it('runs a read-only local review over the PR diff', async () => {
    prs.readPullRequestDiff.mockResolvedValue('diff --git a/x b/x');
    headless.runHeadlessCliPrompt.mockResolvedValue({
      ok: true,
      text: 'Looks good.',
      cliName: 'Codex',
    });
    const result = await invoke<SuggestGitTextResult>(
      IPC.pullRequests.localReview,
      PROJECT_ID,
      'req-2',
      { instructions: 'Look at the parser only.' },
    );
    expect(result).toMatchObject({ ok: true, text: 'Looks good.', cliName: 'Codex' });
    const [prompt, , options] = headless.runHeadlessCliPrompt.mock.calls[0] ?? [];
    expect(prompt).toMatch(/^Look at the parser only\.\n\nThe diff:/);
    expect(prompt).toContain('diff --git a/x b/x');
    expect(options?.allowWrites).toBeFalsy();
    // Nothing picked: the project's CLI, falling back like any other background run.
    expect(options).toMatchObject({ preferredCliId: 'claude', strictCli: false });
  });

  it('uses the default prompt on the project CLI when no setup is sent, as the phone asks', async () => {
    prs.readPullRequestDiff.mockResolvedValue('diff --git a/x b/x');
    headless.runHeadlessCliPrompt.mockResolvedValue({ ok: true, text: 'Fine.', cliName: 'Codex' });
    await invoke(IPC.pullRequests.localReview, PROJECT_ID, 'req-7');
    const [prompt, , options] = headless.runHeadlessCliPrompt.mock.calls[0] ?? [];
    expect(prompt).toMatch(/^Review pull request #7 "Add it" \(feature into master\)/);
    expect(prompt).toContain('diff --git a/x b/x');
    expect(options).toMatchObject({ preferredCliId: 'claude', strictCli: false });
  });

  it('runs the review on the CLI, model and effort the user picked, and nothing else', async () => {
    prs.readPullRequestDiff.mockResolvedValue('diff --git a/x b/x');
    headless.runHeadlessCliPrompt.mockResolvedValue({ ok: true, text: 'Fine.', cliName: 'Codex' });
    await invoke(IPC.pullRequests.localReview, PROJECT_ID, 'req-3', {
      instructions: 'Review it.',
      cliId: 'claude-code',
      model: 'opus',
      effort: 'high',
    });
    const [, , options] = headless.runHeadlessCliPrompt.mock.calls[0] ?? [];
    expect(options).toMatchObject({ preferredCliId: 'claude-code', strictCli: true });
    expect(options?.runArgs).toEqual(expect.arrayContaining(['--model', 'opus']));
    expect(options?.runArgs?.join(' ')).toContain('high');
  });

  it('drops a model that reads as a flag and an effort it does not know', async () => {
    prs.readPullRequestDiff.mockResolvedValue('diff --git a/x b/x');
    headless.runHeadlessCliPrompt.mockResolvedValue({ ok: true, text: 'Fine.', cliName: 'Codex' });
    await invoke(IPC.pullRequests.localReview, PROJECT_ID, 'req-4', {
      instructions: 'Review it.',
      cliId: 'claude-code',
      model: '--dangerously-skip-permissions',
      effort: 'ludicrous',
    });
    const [, , options] = headless.runHeadlessCliPrompt.mock.calls[0] ?? [];
    expect(options?.runArgs).toEqual([]);
  });

  it('refuses an empty or oversized review prompt before reading the PR', async () => {
    const empty = await invoke<SuggestGitTextResult>(
      IPC.pullRequests.localReview,
      PROJECT_ID,
      'req-5',
      { instructions: '   ' },
    );
    expect(empty).toMatchObject({ ok: false, error: 'The review prompt is empty.' });
    const huge = await invoke<SuggestGitTextResult>(
      IPC.pullRequests.localReview,
      PROJECT_ID,
      'req-6',
      { instructions: 'x'.repeat(20_001) },
    );
    expect(huge.ok).toBe(false);
    expect(huge.error).toContain('too long');
    expect(prs.readBranchPullRequest).not.toHaveBeenCalled();
    expect(headless.runHeadlessCliPrompt).not.toHaveBeenCalled();
  });

  it('reviews a pull request of another repository and returns its findings', async () => {
    prs.readPullRequestDiff.mockResolvedValue(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1 +1,2 @@',
        ' one',
        '+two',
      ].join('\n'),
    );
    headless.runHeadlessCliPrompt.mockResolvedValue({
      ok: true,
      cliName: 'Claude Code',
      text: [
        'Thinking...',
        '```json',
        JSON.stringify({
          summary: 'One bug.',
          findings: [
            { path: 'src/a.ts', line: 2, severity: 'major', title: 'Bug', body: 'Fix it.' },
            { path: 'src/a.ts', line: 30, severity: 'nit', title: 'Far', body: 'Hm.' },
          ],
        }),
        '```',
      ].join('\n'),
    });

    const result = await invoke<RequestedReviewResult>(
      IPC.pullRequests.requestedReview,
      PROJECT_ID,
      'req-r1',
      { repo: 'other/lib', number: 12, instructions: 'Be kind.', cliId: 'claude-code' },
    );

    expect(result).toEqual({
      ok: true,
      cliName: 'Claude Code',
      summary: 'One bug.',
      unstructured: false,
      findings: [
        {
          id: 'f1',
          path: 'src/a.ts',
          line: 2,
          severity: 'major',
          title: 'Bug',
          body: 'Fix it.',
          onDiff: true,
        },
        {
          id: 'f2',
          path: 'src/a.ts',
          line: 30,
          severity: 'nit',
          title: 'Far',
          body: 'Hm.',
          onDiff: false,
        },
      ],
    });
    expect(prs.readPullRequestDiff).toHaveBeenCalledWith(FOLDER, 12, 'other/lib');
    expect(prs.readBranchPullRequest).not.toHaveBeenCalled();
    const [prompt, cwd, options] = headless.runHeadlessCliPrompt.mock.calls[0] ?? [];
    expect(prompt).toMatch(/^Be kind\.\n\nThe diff:/);
    expect(prompt).toContain('"findings"');
    expect(cwd).toBe(FOLDER);
    expect(options?.allowWrites).toBeFalsy();
    expect(options).toMatchObject({
      requestId: 'req-r1',
      preferredCliId: 'claude-code',
      strictCli: true,
    });
  });

  it('hands a prose answer back as the summary', async () => {
    prs.readPullRequestDiff.mockResolvedValue('diff --git a/x b/x');
    headless.runHeadlessCliPrompt.mockResolvedValue({
      ok: true,
      text: ' Looks fine to me. ',
      cliName: 'Codex',
    });
    await expect(
      invoke(IPC.pullRequests.requestedReview, PROJECT_ID, 'req-r2', {
        repo: 'other/lib',
        number: 12,
        instructions: 'Go.',
      }),
    ).resolves.toEqual({
      ok: true,
      cliName: 'Codex',
      summary: 'Looks fine to me.',
      findings: [],
      unstructured: true,
    });
  });

  it('passes a failed or cancelled run through', async () => {
    prs.readPullRequestDiff.mockResolvedValue('diff --git a/x b/x');
    headless.runHeadlessCliPrompt.mockResolvedValue({ ok: false, cancelled: true });
    await expect(
      invoke(IPC.pullRequests.requestedReview, PROJECT_ID, 'req-r3', {
        repo: 'other/lib',
        number: 12,
        instructions: 'Go.',
      }),
    ).resolves.toMatchObject({ ok: false, cancelled: true });
    prs.readPullRequestDiff.mockRejectedValue(
      Object.assign(new Error('x'), { stderr: 'no such PR' }),
    );
    await expect(
      invoke(IPC.pullRequests.requestedReview, PROJECT_ID, 'req-r4', {
        repo: 'other/lib',
        number: 12,
        instructions: 'Go.',
      }),
    ).resolves.toEqual({ ok: false, error: 'no such PR' });
  });

  it('refuses a hostile repository, number or prompt before reading anything', async () => {
    const bad = [
      { repo: '--repo/x', number: 1, instructions: 'Go.' },
      { repo: 'a/b c', number: 1, instructions: 'Go.' },
      { repo: 'other/lib', number: 0, instructions: 'Go.' },
      { repo: 'other/lib', number: '1', instructions: 'Go.' },
      { repo: 'other/lib', number: 1, instructions: '  ' },
      { repo: 'other/lib', number: 1, instructions: 'x'.repeat(20_001) },
      undefined,
    ];
    for (const input of bad) {
      const result = await invoke<RequestedReviewResult>(
        IPC.pullRequests.requestedReview,
        PROJECT_ID,
        'req-bad',
        input,
      );
      expect(result.ok).toBe(false);
    }
    expect(prs.readPullRequestDiff).not.toHaveBeenCalled();
    expect(headless.runHeadlessCliPrompt).not.toHaveBeenCalled();
  });

  it('cancels either run by request id', async () => {
    await invoke(IPC.pullRequests.cancelAi, 'req-2');
    expect(headless.cancelHeadlessPrompt).toHaveBeenCalledWith('req-2');
  });
});
