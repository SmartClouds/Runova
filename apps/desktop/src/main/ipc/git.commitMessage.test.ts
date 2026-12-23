import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuggestGitTextResult } from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { hasGit, initGitRepo } from '../../test/main/fixtures';
import { invoke, loadIpc, useTempUserData } from '../../test/main/ipcHarness';

/**
 * The sparkle button's answer, for the window and a phone alike. The CLI is faked; what matters is
 * that a body it wrote as one long line comes back wrapped, or a commitlint hook refuses the commit.
 */

const userData = useTempUserData();

const headless = vi.hoisted(() => ({
  runHeadlessCliPrompt: vi.fn(),
  cancelHeadlessPrompt: vi.fn(() => true),
}));
vi.mock('../cli/headlessPrompt', () => headless);
vi.mock('../pipelines/watcher', () => ({ schedulePipelineCheck: vi.fn() }));

// Loaded once here so the cold transform is not counted in a hook's time limit.
await import('./git');

beforeEach(async () => {
  if (!hasGit()) return;
  vi.clearAllMocks();
  const repo = initGitRepo({ 'README.md': '# app\n' });
  userData.writeData('projects.json', [
    {
      id: 'p1',
      name: 'App',
      folderPath: repo.dir,
      cliId: 'claude',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  await loadIpc(
    () => import('./git'),
    (module) => module.registerGitHandlers(),
  );
});

const suggest = () => invoke<SuggestGitTextResult>(IPC.git.suggestCommitMessage, 'p1', 'r1', 'all');

describe.runIf(hasGit())('suggestCommitMessage', () => {
  it('wraps a body the CLI wrote as one long line', async () => {
    const body = 'Admins can create a backup, download it and restore it later. '.repeat(4).trim();
    headless.runHeadlessCliPrompt.mockResolvedValue({
      ok: true,
      text: `feat(backup): add backups\n\n${body}`,
      cliName: 'Claude Code',
    });

    const result = await suggest();

    expect(result).toMatchObject({ ok: true, cliName: 'Claude Code' });
    const lines = (result.text ?? '').split('\n');
    expect(lines[0]).toBe('feat(backup): add backups');
    expect(lines.every((line) => line.length <= 100)).toBe(true);
    expect(lines.slice(2).join(' ')).toBe(body);
  });

  it('passes a failure on as it is', async () => {
    headless.runHeadlessCliPrompt.mockResolvedValue({ ok: false, error: 'Not signed in.' });
    expect(await suggest()).toMatchObject({ ok: false, error: 'Not signed in.' });
  });
});
