import { MANAGE_METHODS } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import { cliMethods, type ManageCliDeps } from './cliMethods';

function deps(change: Partial<ManageCliDeps> = {}): ManageCliDeps {
  return {
    installed: async () => [
      { id: 'claude-code', name: 'Claude Code CLI' },
      { id: 'codex-cli', name: 'Codex CLI' },
      { id: 'gemini-cli', name: 'Gemini CLI' },
    ],
    defaultFor: async () => 'codex-cli',
    start: vi.fn(async () => ({ sessionId: 'tab-9', title: 'Codex CLI · from phone' })),
    ...change,
  };
}

function call(all: ManageCliDeps, method: string, params?: unknown) {
  return (cliMethods(all)[method] as (p: unknown) => Promise<unknown>)(params);
}

describe('starting a CLI from a phone', () => {
  it("offers what is installed, the project's own first", async () => {
    const defaultFor = vi.fn(async () => 'codex-cli');

    await expect(call(deps({ defaultFor }), 'clis.choices', { projectId: 'p1' })).resolves.toEqual([
      { id: 'codex-cli', name: 'Codex CLI', isDefault: true },
      { id: 'claude-code', name: 'Claude Code CLI', isDefault: false },
      { id: 'gemini-cli', name: 'Gemini CLI', isDefault: false },
    ]);
    expect(defaultFor).toHaveBeenCalledWith('p1');
  });

  it('marks none when the usual one is not installed', async () => {
    const all = deps({ defaultFor: async () => 'aider' });
    const choices = (await call(all, 'clis.choices', { projectId: 'p1' })) as {
      id: string;
      isDefault: boolean;
    }[];

    expect(choices.map((one) => one.id)).toEqual(['claude-code', 'codex-cli', 'gemini-cli']);
    expect(choices.some((one) => one.isDefault)).toBe(false);
  });

  it('starts the one picked in the project', async () => {
    const all = deps();

    await expect(
      call(all, 'clis.start', { projectId: 'p1', cliId: 'gemini-cli' }),
    ).resolves.toEqual({ sessionId: 'tab-9', title: 'Codex CLI · from phone' });
    expect(all.start).toHaveBeenCalledWith('p1', 'gemini-cli');
  });

  it('needs a project and a CLI', async () => {
    const all = deps();
    await expect(call(all, 'clis.choices')).rejects.toMatchObject({ code: 'bad-params' });
    await expect(call(all, 'clis.start', { cliId: 'codex-cli' })).rejects.toMatchObject({
      code: 'bad-params',
    });
    await expect(call(all, 'clis.start', { projectId: 'p1' })).rejects.toMatchObject({
      code: 'bad-params',
    });
    await expect(
      call(all, 'clis.start', { projectId: 'p1', cliId: 'x'.repeat(200) }),
    ).rejects.toMatchObject({ code: 'bad-params' });
    expect(all.start).not.toHaveBeenCalled();
  });

  it('passes on why it could not start', async () => {
    const all = deps({
      start: async () => {
        throw new Error('That project is not on this computer.');
      },
    });

    await expect(
      call(all, 'clis.start', { projectId: 'gone', cliId: 'codex-cli' }),
    ).rejects.toMatchObject({ code: 'failed', message: 'That project is not on this computer.' });
  });

  it('needs the terminal permission', () => {
    expect(MANAGE_METHODS['clis.choices']).toEqual({ scope: 'terminal', risk: 'read' });
    expect(MANAGE_METHODS['clis.start']).toEqual({ scope: 'terminal', risk: 'danger' });
  });
});
