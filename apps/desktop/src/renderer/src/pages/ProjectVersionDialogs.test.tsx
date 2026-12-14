import type { GitStatus, GitTagInfo, VersionFileChange } from '@shared/apiTypes';
import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/renderer/renderWithProviders';

/**
 * The "Tag a version" flow, from the form through "Update version in files" and back.
 *
 * What these guard above all is that the form survives the trip. The dialogs are unmounted
 * and remounted constantly (the handoff between the two of them, switching Workspace
 * projects, following the run's toast from the project page to the Workspace), and a version
 * the user got from "Suggest with AI" is expensive to ask for twice.
 */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    custom: vi.fn(),
  }),
);
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

// Monaco's real module pulls in Vite `?worker` imports that only exist in a Vite build, and
// the file review renders a diff editor. Stand-ins keep this suite in jsdom.
vi.mock('@/components/editor/MonacoEditor', () => ({
  MonacoEditor: ({ value }: { value: string }) => (
    <textarea aria-label="Editor" readOnly value={value} />
  ),
}));
vi.mock('@/components/editor/MonacoDiffEditor', () => ({
  MonacoDiffEditor: () => <div />,
  languageFor: () => 'plaintext',
}));

const { ProjectVersionDialogs } = await import('./ProjectDetailPage');
const { useVersionDialogStore } = await import('@/stores/versionDialogStore');
const { resolveConfirm, useConfirmStore } = await import('@/stores/confirmStore');
const { useApplyVersionLogStore } = await import('@/stores/applyVersionLogStore');
const { queryKeys } = await import('@/lib/queryKeys');

const status = {
  isRepo: true,
  branch: 'master',
  defaultBranch: 'master',
  hasRemote: true,
  ahead: 0,
  behind: 0,
  files: [],
  branches: [],
} as unknown as GitStatus;

const tags = {
  latestTag: 'v1.0.0',
  commitsSinceLatestTag: 3,
  recentTags: ['v1.0.0'],
  prefixes: ['v'],
  hasRemote: true,
} as unknown as GitTagInfo;

const failedRun = { ok: false, output: '', changes: [], error: 'The CLI exited with code 1.' };

type Bridge = Record<string, unknown>;

function renderDialogs(bridge: Bridge = {}, queryClient?: QueryClient) {
  return renderWithProviders(<ProjectVersionDialogs projectId="p1" open onOpenChange={vi.fn()} />, {
    bridge: { 'git.status': status, 'git.tags': tags, ...bridge },
    queryClient,
  });
}

function versionInput(): HTMLInputElement {
  return screen.getByLabelText('Version') as HTMLInputElement;
}

function messageInput(): HTMLTextAreaElement {
  return screen.getByLabelText('Tag message (optional)') as HTMLTextAreaElement;
}

/** The footer holds the only one, so a second copy in a banner fails here. */
function retryButton(): HTMLElement {
  return screen.getByRole('button', { name: /Try again/ });
}

beforeEach(() => {
  useVersionDialogStore.setState({ openProjectId: null, applyTags: {}, drafts: {} });
  useApplyVersionLogStore.setState({ logs: {} });
  localStorage.clear();
  vi.clearAllMocks();
});

describe('ProjectVersionDialogs', () => {
  it('shows what the run is doing in a read-only log, and keeps it once the run is over', async () => {
    let finish: (result: typeof failedRun) => void = () => undefined;
    let requestId = '';
    const { user, bridge } = renderDialogs({
      'git.applyVersion': (input: { requestId: string }) => {
        requestId = input.requestId;
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    });

    await user.type(await screen.findByLabelText('Version'), '1.1.0');
    await user.click(screen.getByRole('button', { name: /Update version in files/ }));

    const output = await screen.findByRole('log', { name: 'Run output' });
    expect(screen.getByText('Live output')).toBeTruthy();
    expect(within(output).getByText('Starting your CLI…')).toBeTruthy();
    // Nothing to type into: the run has no terminal behind it.
    expect(within(output).queryByRole('textbox')).toBeNull();
    expect(output.getAttribute('aria-readonly')).toBe('true');

    bridge.$emit('git.onApplyVersionLog', { requestId, lines: ['› Edit package.json'] });
    bridge.$emit('git.onApplyVersionLog', {
      requestId: 'another-run',
      lines: ['› Edit other.json'],
    });
    bridge.$emit('git.onApplyVersionLog', { requestId, lines: ['$ git status --short'] });

    await waitFor(() => expect(output.textContent).toContain('Edit package.json'));
    expect(output.textContent).toContain('git status --short');
    expect(output.textContent).not.toContain('other.json');
    expect(screen.getByText(/2 lines/)).toBeTruthy();

    finish(failedRun);
    const toggle = await screen.findByRole('button', { name: 'Run log' });
    expect(screen.queryByText('Live output')).toBeNull();
    expect(screen.queryByRole('log')).toBeNull();
    await user.click(toggle);
    expect((await screen.findByRole('log', { name: 'Run output' })).textContent).toContain(
      'Edit package.json',
    );
    // The run is over, so it stops listening.
    expect(bridge.$listenerCount('git.onApplyVersionLog')).toBe(0);
  });

  it.each([
    ['cancelled', { ok: false, cancelled: true, output: '', changes: [] }, /^Cancelled\./],
    ['failed', failedRun, /The run failed/],
    ['changed nothing', { ok: true, output: '', changes: [] }, /without changing any files/],
    [
      'stopped early',
      { ok: true, output: '', changes: [], committedByCli: true, warning: 'Out of credit.' },
      /The CLI stopped/,
    ],
  ])('offers one retry, next to Back to tag, when the run %s', async (_name, result, message) => {
    // The message and the footer each used to have their own, for the same action.
    const applyVersion = vi.fn(async () => result);
    const { user } = renderDialogs({ 'git.applyVersion': applyVersion });

    await user.type(await screen.findByLabelText('Version'), '1.1.0');
    await user.click(screen.getByRole('button', { name: /Update version in files/ }));
    await screen.findByText(message);

    const retry = screen.getByRole('button', { name: /Try again|Run again/ });
    expect(retry.parentElement).toBe(
      screen.getByRole('button', { name: /Back to tag/ }).parentElement,
    );
    await user.click(retry);
    await waitFor(() => expect(applyVersion).toHaveBeenCalledTimes(2));
  });

  it('keeps the version and message when a failed run is retried and the user goes back', async () => {
    const { user } = renderDialogs({ 'git.applyVersion': async () => failedRun });

    await user.type(await screen.findByLabelText('Version'), '1.1.0');
    await user.type(messageInput(), 'Ship the thing');

    await user.click(screen.getByRole('button', { name: /Update version in files/ }));
    await waitFor(() => expect(retryButton()).toBeTruthy());
    await user.click(retryButton());
    await waitFor(() => expect(retryButton()).toBeTruthy());
    await user.click(screen.getByRole('button', { name: /Back to tag/ }));

    expect((await screen.findByLabelText('Version')).getAttribute('value')).toBe('1.1.0');
    expect(messageInput().value).toBe('Ship the thing');
  });

  it('keeps the form when the dialogs are remounted mid-run', async () => {
    // What a "Review" click on the run's toast does: the project page unmounts, the Workspace
    // mounts its own copy of these dialogs, and the same run is picked up there.
    const first = renderDialogs({ 'git.applyVersion': async () => failedRun });

    await first.user.type(await screen.findByLabelText('Version'), '2.0.0');
    await first.user.type(messageInput(), 'A big one');
    await first.user.click(screen.getByRole('button', { name: /Update version in files/ }));
    await waitFor(() => expect(retryButton()).toBeTruthy());
    first.unmount();

    const second = renderDialogs({ 'git.applyVersion': async () => failedRun });
    await waitFor(() => expect(retryButton()).toBeTruthy());
    await second.user.click(screen.getByRole('button', { name: /Back to tag/ }));

    expect((await screen.findByLabelText('Version')).getAttribute('value')).toBe('2.0.0');
    expect(messageInput().value).toBe('A big one');
    // The step it already ran for is remembered too, so creating the tag doesn't ask the user
    // to confirm skipping a step they did run.
    expect(screen.getByText(/Files updated to/)).toBeTruthy();
  });

  it('keeps a suggested version when the dialogs are remounted', async () => {
    const suggestTag = vi.fn(async () => ({
      ok: true,
      tag: 'v1.1.0',
      reason: 'Two features since v1.0.0.',
      message: 'Adds the widget.',
      cliName: 'Claude',
    }));
    const first = renderDialogs({ 'git.suggestTag': suggestTag });

    await first.user.click(await screen.findByRole('button', { name: /Suggest with AI/ }));
    await waitFor(() => expect(versionInput().value).toBe('1.1.0'));
    first.unmount();

    renderDialogs({ 'git.suggestTag': suggestTag });

    expect((await screen.findByLabelText('Version')).getAttribute('value')).toBe('1.1.0');
    expect(messageInput().value).toBe('Adds the widget.');
    expect(screen.getByText('Two features since v1.0.0.')).toBeTruthy();
    // The point of keeping it: the CLI is not asked a second time.
    expect(suggestTag).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed version commit on screen and stops the tag from skipping past it', async () => {
    // The commit used to fail at random when another git held .git/index.lock. The error was
    // a toast that was easy to miss, and "Back to tag" then led straight into tagging a commit
    // that still had the old version, with only a soft "uncommitted files" note to go on.
    const lockError =
      "fatal: Unable to create 'E:/repo/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository";
    const bump = {
      path: 'package.json',
      kind: 'modified',
      beforeId: 'a'.repeat(40),
      afterId: 'b'.repeat(40),
      beforeRawId: null,
      afterRawId: null,
      additions: 1,
      deletions: 1,
      diff: '@@ -1 +1 @@\n-{ "version": "1.0.0" }\n+{ "version": "1.1.0" }',
    };
    const createTag = vi.fn();
    const { user } = renderDialogs({
      'git.status': { ...status, files: [{ x: ' ', y: 'M', path: 'package.json' }] },
      'git.applyVersion': async () => ({ ok: true, output: '', changes: [bump] }),
      'git.commit': async () => ({ ok: false, message: lockError }),
      'git.createTag': createTag,
    });

    await user.type(await screen.findByLabelText('Version'), '1.1.0');
    await user.click(screen.getByRole('button', { name: /Update version in files/ }));
    const decision = await screen.findByRole('group', { name: 'Decision for package.json' });
    await user.click(within(decision).getByRole('button', { name: /Keep/ }));
    const commit = await screen.findByRole('button', { name: /Commit 1 kept file/ });
    await waitFor(() => expect(commit.hasAttribute('disabled')).toBe(false));
    await user.click(commit);

    expect(await screen.findByText(/The commit failed/)).toBeTruthy();
    expect(screen.getByText(/index\.lock': File exists/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Back to tag/ }));
    expect(await screen.findByText(/isn't committed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Review and commit/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Create & push tag/ }));
    await waitFor(() =>
      expect(useConfirmStore.getState().title).toBe('Version bump not committed'),
    );
    expect(createTag).not.toHaveBeenCalled();
  });

  it('still shows the commit running, then how it failed, when the dialogs are remounted', async () => {
    // Leaving mid-commit used to bring back a live Commit button, so a second commit could start
    // on top of the first, and a failure was gone once its toast was.
    const bump = {
      path: 'package.json',
      kind: 'modified',
      beforeId: 'a'.repeat(40),
      afterId: 'b'.repeat(40),
      beforeRawId: null,
      afterRawId: null,
      additions: 1,
      deletions: 1,
      diff: '@@ -1 +1 @@\n-{ "version": "1.0.0" }\n+{ "version": "1.1.0" }',
    };
    let finishCommit: (result: { ok: boolean; message: string }) => void = () => undefined;
    const commit = vi.fn(
      () =>
        new Promise((resolve) => {
          finishCommit = resolve;
        }),
    );
    const bridge = {
      'git.applyVersion': async () => ({ ok: true, output: '', changes: [bump] }),
      'git.commit': commit,
    };
    const first = renderDialogs(bridge);

    await first.user.type(await screen.findByLabelText('Version'), '1.1.0');
    await first.user.click(screen.getByRole('button', { name: /Update version in files/ }));
    const decision = await screen.findByRole('group', { name: 'Decision for package.json' });
    await first.user.click(within(decision).getByRole('button', { name: /Keep/ }));
    await first.user.click(await screen.findByRole('button', { name: /Commit 1 kept file/ }));
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    first.unmount();

    renderDialogs(bridge, first.queryClient);
    const pending = await screen.findByRole('button', { name: /Committing/ });
    expect(pending.hasAttribute('disabled')).toBe(true);

    finishCommit({ ok: false, message: 'A hook said no.' });
    expect(await screen.findByText(/The commit failed/)).toBeTruthy();
    expect(screen.getByText('A hook said no.')).toBeTruthy();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('runs a finished bump again after putting its edits back the way they were', async () => {
    // A run can finish fine and still get the version wrong, and the dialog used to offer a
    // second go only when the run failed. The new run has to start from the files as they were,
    // or it finds the version already set in them and leaves them out of its review.
    const bump = {
      path: 'app/windows/runner/Runner.rc',
      kind: 'modified',
      beforeId: 'a'.repeat(40),
      afterId: 'b'.repeat(40),
      beforeRawId: 'c'.repeat(40),
      afterRawId: null,
      additions: 1,
      deletions: 1,
      diff: '@@ -1 +1 @@\n-#define VERSION_AS_STRING "1.3.0"\n+#define VERSION_AS_STRING "3.1.2"',
    };
    const applyVersion = vi.fn(async () => ({ ok: true, output: '', changes: [bump] }));
    const swapVersionFile = vi.fn(async () => ({ ok: true, message: 'Updated.' }));
    const { user } = renderDialogs({
      'git.applyVersion': applyVersion,
      'git.swapVersionFile': swapVersionFile,
    });

    await user.type(await screen.findByLabelText('Version'), '3.1.2');
    await user.click(screen.getByRole('button', { name: /Update version in files/ }));
    await screen.findByRole('group', { name: `Decision for ${bump.path}` });
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();

    // Saying no leaves the file and the review alone.
    await user.click(screen.getByRole('button', { name: /Run again/ }));
    await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
    expect(useConfirmStore.getState().items).toEqual([{ name: bump.path }]);
    resolveConfirm(false);
    await waitFor(() => expect(useConfirmStore.getState().open).toBe(false));
    expect(swapVersionFile).not.toHaveBeenCalled();
    expect(applyVersion).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Run again/ }));
    await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
    resolveConfirm(true);

    await waitFor(() => expect(applyVersion).toHaveBeenCalledTimes(2));
    expect(swapVersionFile).toHaveBeenCalledWith({
      projectId: 'p1',
      path: bump.path,
      fromId: bump.afterId,
      toId: bump.beforeId,
      toRawId: bump.beforeRawId,
    });
  });

  it('does not run again when a file cannot be put back', async () => {
    const bump = {
      path: 'package.json',
      kind: 'modified',
      beforeId: 'a'.repeat(40),
      afterId: 'b'.repeat(40),
      beforeRawId: null,
      afterRawId: null,
      additions: 1,
      deletions: 1,
      diff: '@@ -1 +1 @@\n-{ "version": "1.0.0" }\n+{ "version": "1.1.0" }',
    };
    const applyVersion = vi.fn(async () => ({ ok: true, output: '', changes: [bump] }));
    const { user } = renderDialogs({
      'git.applyVersion': applyVersion,
      'git.swapVersionFile': async () => ({
        ok: false,
        message: 'package.json changed again after the run, so it was left as it is.',
      }),
    });

    await user.type(await screen.findByLabelText('Version'), '1.1.0');
    await user.click(screen.getByRole('button', { name: /Update version in files/ }));
    await screen.findByRole('group', { name: 'Decision for package.json' });
    await user.click(screen.getByRole('button', { name: /Run again/ }));
    await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
    resolveConfirm(true);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/changed again/)),
    );
    expect(applyVersion).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('group', { name: 'Decision for package.json' })).toBeTruthy();
  });

  describe('reviewing the changed files', () => {
    // Keep and Revert used to write to disk on every click, and the picks lived in the dialog's
    // own state. Any remount (switching Workspace projects, following the run's toast, Back to
    // tag) threw the picks away while the files stayed reverted, so the next Revert named the
    // wrong version as the file's current one and git refused it ("changed again after the
    // run"). Now the picks are marks kept per run, and the commit button writes them.
    const pkg: VersionFileChange = {
      path: 'package.json',
      kind: 'modified',
      beforeId: 'a'.repeat(40),
      afterId: 'b'.repeat(40),
      beforeRawId: 'c'.repeat(40),
      afterRawId: null,
      additions: 1,
      deletions: 1,
      diff: '@@ -1 +1 @@\n-{ "version": "1.0.0" }\n+{ "version": "1.1.0" }',
    };
    const plist: VersionFileChange = {
      path: 'app/ios/Info.plist',
      kind: 'modified',
      beforeId: 'd'.repeat(40),
      afterId: 'e'.repeat(40),
      beforeRawId: null,
      afterRawId: 'f'.repeat(40),
      additions: 1,
      deletions: 1,
      diff: '@@ -1 +1 @@\n-<string>1.0.0</string>\n+<string>1.1.0</string>',
    };
    const ok = { ok: true, message: 'Done.' };
    type User = ReturnType<typeof renderDialogs>['user'];

    function decision(path: string): HTMLElement {
      return screen.getByRole('group', { name: `Decision for ${path}` });
    }

    function revertPressed(path: string): string | null {
      return within(decision(path))
        .getByRole('button', { name: 'Revert' })
        .getAttribute('aria-pressed');
    }

    async function pick(user: User, path: string, choice: 'Keep' | 'Revert'): Promise<void> {
      await user.click(within(decision(path)).getByRole('button', { name: choice }));
    }

    async function startRun(user: User): Promise<void> {
      await user.type(await screen.findByLabelText('Version'), '1.1.0');
      await user.click(screen.getByRole('button', { name: /Update version in files/ }));
      await screen.findByRole('group', { name: `Decision for ${pkg.path}` });
    }

    it('only marks Keep and Revert, and writes them when the commit button is clicked', async () => {
      const swapVersionFile = vi.fn(async () => ok);
      const commit = vi.fn(async () => ok);
      const { user } = renderDialogs({
        'git.applyVersion': async () => ({ ok: true, output: '', changes: [pkg, plist] }),
        'git.swapVersionFile': swapVersionFile,
        'git.commit': commit,
      });
      await startRun(user);

      // A wrong click is taken back with the other button, and none of it reaches the disk.
      await pick(user, pkg.path, 'Keep');
      await pick(user, pkg.path, 'Revert');
      await pick(user, plist.path, 'Revert');
      await pick(user, plist.path, 'Keep');
      expect(revertPressed(pkg.path)).toBe('true');
      expect(revertPressed(plist.path)).toBe('false');
      expect(screen.getByText(/1 to keep · 1 to revert/)).toBeTruthy();
      expect(screen.getByText(/the changes marked Revert in 1 file go back first/)).toBeTruthy();
      expect(swapVersionFile).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: /Commit 1 kept file/ }));

      await waitFor(() => expect(commit).toHaveBeenCalled());
      expect(swapVersionFile).toHaveBeenCalledTimes(1);
      expect(swapVersionFile).toHaveBeenCalledWith({
        projectId: 'p1',
        path: pkg.path,
        fromId: pkg.afterId,
        toId: pkg.beforeId,
        toRawId: pkg.beforeRawId,
      });
      expect(commit).toHaveBeenCalledWith('p1', expect.any(String), [plist.path]);
      // The revert lands before the commit, so the commit sees the tree the user asked for.
      expect(swapVersionFile.mock.invocationCallOrder[0]).toBeLessThan(
        commit.mock.invocationCallOrder[0],
      );
      expect(await screen.findByText(/Committed\. Tagging is unlocked/)).toBeTruthy();
    });

    it('reverts every file and commits nothing when nothing is kept', async () => {
      const swapVersionFile = vi.fn(async () => ok);
      const commit = vi.fn(async () => ok);
      const { user } = renderDialogs({
        'git.applyVersion': async () => ({ ok: true, output: '', changes: [pkg, plist] }),
        'git.swapVersionFile': swapVersionFile,
        'git.commit': commit,
      });
      await startRun(user);

      await user.click(screen.getByRole('button', { name: /Revert the rest/ }));
      expect(swapVersionFile).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: /Revert 2 files/ }));

      expect(await screen.findByText(/Every change was reverted/)).toBeTruthy();
      expect(swapVersionFile).toHaveBeenCalledTimes(2);
      expect(commit).not.toHaveBeenCalled();
    });

    it('shows a revert that fails, commits nothing and keeps the picks', async () => {
      const commit = vi.fn(async () => ok);
      const { user } = renderDialogs({
        'git.applyVersion': async () => ({ ok: true, output: '', changes: [pkg, plist] }),
        'git.swapVersionFile': async () => ({
          ok: false,
          message: 'package.json changed again after the run, so it was left as it is.',
        }),
        'git.commit': commit,
      });
      await startRun(user);

      await pick(user, pkg.path, 'Revert');
      await pick(user, plist.path, 'Keep');
      await user.click(screen.getByRole('button', { name: /Commit 1 kept file/ }));

      expect(await screen.findByText(/A file could not be reverted/)).toBeTruthy();
      expect(screen.getByText(/changed again after the run/)).toBeTruthy();
      expect(commit).not.toHaveBeenCalled();
      expect(revertPressed(pkg.path)).toBe('true');
    });

    it('keeps the picks and what was written through a remount', async () => {
      const swapVersionFile = vi.fn(async () => ok);
      const bridge = {
        'git.applyVersion': async () => ({ ok: true, output: '', changes: [pkg, plist] }),
        'git.swapVersionFile': swapVersionFile,
        'git.commit': async () => ({ ok: false, message: 'index.lock exists' }),
      };
      const first = renderDialogs(bridge);
      await startRun(first.user);

      // The revert lands, then the commit fails, so package.json is back to its old self.
      await pick(first.user, pkg.path, 'Revert');
      await pick(first.user, plist.path, 'Keep');
      await first.user.click(screen.getByRole('button', { name: /Commit 1 kept file/ }));
      expect(await screen.findByText(/The commit failed/)).toBeTruthy();
      expect(swapVersionFile).toHaveBeenCalledTimes(1);
      first.unmount();

      const second = renderDialogs(bridge, first.queryClient);
      await screen.findByRole('group', { name: `Decision for ${pkg.path}` });
      expect(revertPressed(pkg.path)).toBe('true');

      // Running again only puts back what still holds the run's result. package.json is
      // already reverted, and swapping it again from the run's version is what git refused.
      await second.user.click(screen.getByRole('button', { name: /Run again/ }));
      await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
      expect(useConfirmStore.getState().items).toEqual([{ name: plist.path }]);
      resolveConfirm(true);

      await waitFor(() => expect(swapVersionFile).toHaveBeenCalledTimes(2));
      expect(swapVersionFile).toHaveBeenLastCalledWith({
        projectId: 'p1',
        path: plist.path,
        fromId: plist.afterId,
        toId: plist.beforeId,
        toRawId: plist.beforeRawId,
      });
    });
  });

  it('refreshes the commit lists after creating a tag, since HEAD does not move', async () => {
    // Without this the History dialog and the workspace commit list kept showing the commit
    // with no tag chip, while the tag was already on GitHub.
    const createTag = vi.fn(async () => ({ ok: true, message: 'Created tag v1.1.0.' }));
    const { user, queryClient } = renderDialogs({ 'git.createTag': createTag });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    await user.type(await screen.findByLabelText('Version'), '1.1.0');
    await user.click(screen.getByRole('button', { name: /Create & push tag/ }));
    // The files were never updated for this version, so it asks before tagging.
    await waitFor(() =>
      expect(useConfirmStore.getState().title).toBe('Skip updating version in files?'),
    );
    resolveConfirm(true);

    await waitFor(() => expect(createTag).toHaveBeenCalled());
    await waitFor(() =>
      expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toContainEqual(
        queryKeys.gitBranchHistories('p1'),
      ),
    );
  });

  it('cuts a beta from the bump buttons and goes back to stable', async () => {
    const { user } = renderDialogs();

    await user.click(await screen.findByRole('radio', { name: 'Beta' }));
    await user.click(screen.getByRole('button', { name: 'Patch bump to v1.0.1-beta.1' }));
    expect(versionInput().value).toBe('1.0.1-beta.1');
    expect(screen.getByText(/A beta pre-release/)).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Stable' }));
    expect(versionInput().value).toBe('1.0.1');
    expect(screen.getByRole('radio', { name: 'Stable' }).getAttribute('aria-checked')).toBe('true');
  });

  it('numbers the next beta after the ones already tagged', async () => {
    const { user } = renderDialogs({
      'git.tags': {
        ...tags,
        latestTag: 'v1.1.0-beta.2',
        recentTags: ['v1.1.0-beta.2', 'v1.1.0-beta.1', 'v1.0.0'],
      },
    });

    // The typed channel picks the radio, and the bumps follow it. 1.1.0 itself hasn't shipped,
    // so a minor bump lands on it rather than skipping to 1.2.0.
    await user.type(await screen.findByLabelText('Version'), '1.1.0-beta.1');
    expect(screen.getByRole('radio', { name: 'Beta' }).getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Minor bump to v1.1.0-beta.3' }));
    expect(versionInput().value).toBe('1.1.0-beta.3');

    await user.click(screen.getByRole('radio', { name: 'Stable' }));
    expect(versionInput().value).toBe('1.1.0');
    expect(screen.getByRole('button', { name: 'Minor bump to v1.1.0' })).toBeTruthy();
  });

  it('puts an AI suggestion on the chosen channel', async () => {
    const suggestTag = vi.fn(async () => ({ ok: true, tag: 'v1.1.0', cliName: 'Claude' }));
    const { user } = renderDialogs({ 'git.suggestTag': suggestTag });

    await user.click(await screen.findByRole('radio', { name: 'Preview' }));
    await user.click(screen.getByRole('button', { name: /Suggest with AI/ }));

    await waitFor(() => expect(versionInput().value).toBe('1.1.0-preview.1'));
    expect(toast.success).toHaveBeenCalledWith('Claude suggested v1.1.0-preview.1.');
  });

  describe('closing and opening again', () => {
    // Closing the dialog used to throw the whole form away, so a user who closed it to check
    // something came back to empty fields and had to type (or ask the AI for) it all again.

    /** The dialogs behind a real open/closed switch, the way the Git tab and Workspace use them. */
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open tag dialog
          </button>
          <ProjectVersionDialogs projectId="p1" open={open} onOpenChange={setOpen} />
        </>
      );
    }

    function renderHarness(bridge: Bridge = {}) {
      return renderWithProviders(<Harness />, {
        bridge: { 'git.status': status, 'git.tags': tags, ...bridge },
      });
    }

    async function reopen(user: ReturnType<typeof renderHarness>['user']): Promise<void> {
      await waitFor(() => expect(screen.queryByLabelText('Version')).toBeNull());
      await user.click(screen.getByRole('button', { name: 'Open tag dialog' }));
      await screen.findByLabelText('Version');
    }

    it('keeps every field after the close button', async () => {
      const { user } = renderHarness();

      const prefix = (await screen.findByLabelText('Prefix')) as HTMLInputElement;
      await waitFor(() => expect(prefix.value).toBe('v'));
      await user.clear(prefix);
      await user.type(prefix, 'web-v');
      await user.click(screen.getByRole('radio', { name: 'Beta' }));
      await user.type(versionInput(), '2.0.0-beta.1');
      await user.type(messageInput(), 'The big one');

      await user.click(screen.getByRole('button', { name: 'Close' }));
      await reopen(user);

      expect((screen.getByLabelText('Prefix') as HTMLInputElement).value).toBe('web-v');
      expect(versionInput().value).toBe('2.0.0-beta.1');
      expect(messageInput().value).toBe('The big one');
      expect(screen.getByRole('radio', { name: 'Beta' }).getAttribute('aria-checked')).toBe('true');
    });

    it('keeps the fields after Escape', async () => {
      const { user } = renderHarness();

      await user.type(await screen.findByLabelText('Version'), '1.2.3');
      await user.type(messageInput(), 'Fixes');
      await user.keyboard('{Escape}');
      await reopen(user);

      expect(versionInput().value).toBe('1.2.3');
      expect(messageInput().value).toBe('Fixes');
    });

    it('keeps an AI suggestion and its reason, without asking the CLI again', async () => {
      const suggestTag = vi.fn(async () => ({
        ok: true,
        tag: 'v1.1.0',
        reason: 'Two features since v1.0.0.',
        message: 'Adds the widget.',
        cliName: 'Claude',
      }));
      const { user } = renderHarness({ 'git.suggestTag': suggestTag });

      await user.click(await screen.findByRole('button', { name: /Suggest with AI/ }));
      await waitFor(() => expect(versionInput().value).toBe('1.1.0'));
      await user.click(screen.getByRole('button', { name: 'Close' }));
      await reopen(user);

      expect(versionInput().value).toBe('1.1.0');
      expect(messageInput().value).toBe('Adds the widget.');
      expect(screen.getByText('Two features since v1.0.0.')).toBeTruthy();
      expect(suggestTag).toHaveBeenCalledTimes(1);
    });

    it('keeps the fields when the closed dialog is remounted', async () => {
      // Closing and then switching Workspace projects or pages unmounts the dialog as well.
      const first = renderDialogs();
      await first.user.type(await screen.findByLabelText('Version'), '3.0.0');
      await first.user.click(screen.getByRole('button', { name: 'Close' }));
      first.unmount();

      renderDialogs();
      expect((await screen.findByLabelText('Version')).getAttribute('value')).toBe('3.0.0');
    });

    it('starts fresh once the tag is created', async () => {
      const createTag = vi.fn(async () => ({ ok: true, message: 'Created tag v1.1.0-beta.1.' }));
      const { user } = renderHarness({ 'git.createTag': createTag });

      await user.click(await screen.findByRole('radio', { name: 'Beta' }));
      await user.type(versionInput(), '1.1.0-beta.1');
      await user.type(messageInput(), 'First beta');
      await user.click(screen.getByRole('button', { name: /Create & push tag/ }));
      await waitFor(() =>
        expect(useConfirmStore.getState().title).toBe('Skip updating version in files?'),
      );
      resolveConfirm(true);
      await waitFor(() => expect(createTag).toHaveBeenCalled());
      await reopen(user);

      expect(versionInput().value).toBe('');
      expect(messageInput().value).toBe('');
      // A beta is never carried over into the next release by accident.
      expect(screen.getByRole('radio', { name: 'Stable' }).getAttribute('aria-checked')).toBe(
        'true',
      );
    });

    it('keeps the fields when creating the tag fails', async () => {
      const createTag = vi.fn(async () => ({ ok: false, message: 'Push rejected.' }));
      const { user } = renderHarness({ 'git.createTag': createTag });

      await user.type(await screen.findByLabelText('Version'), '1.1.0');
      await user.click(screen.getByRole('button', { name: /Create & push tag/ }));
      await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
      resolveConfirm(true);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Push rejected.'));

      expect(versionInput().value).toBe('1.1.0');
      await user.click(screen.getByRole('button', { name: 'Close' }));
      await reopen(user);
      expect(versionInput().value).toBe('1.1.0');
    });
  });
});
