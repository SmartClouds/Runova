import { beforeEach, describe, expect, it, vi } from 'vitest';

const createTerminalSession = vi.hoisted(() => vi.fn());
const deliverWhenReady = vi.hoisted(() => vi.fn(async () => undefined));
const broadcastToWindows = vi.hoisted(() => vi.fn());
const pins = vi.hoisted(() => ({ pin: vi.fn(), unpin: vi.fn() }));
const settings = vi.hoisted(() => ({ defaultCliId: 'codex-cli' as string | undefined }));

vi.mock('../ipc/terminal', () => ({
  createTerminalSession,
  defaultTerminalShell: () => 'bash',
  subscribeTerminalOutput: vi.fn(),
  writeToShell: vi.fn(),
}));
vi.mock('../ipc/send', () => ({ broadcastToWindows }));
vi.mock('../notifications/osNotification', () => ({ showOsNotification: vi.fn() }));
vi.mock('../relay/delivery', () => ({ deliverWhenReady }));
vi.mock('../store', () => ({
  store: {
    getProjects: async () => [
      { id: 'p1', name: 'Shop', folderPath: '/code/shop' },
      { id: 'p2', name: 'API', folderPath: '/code/api', cliId: 'gemini-cli' },
    ],
    getSettings: async () => settings,
  },
}));
vi.mock('./claudeHooks', () => ({
  claudeHookSettingsPath: async () => null,
  supportsStatusHooks: () => false,
}));
vi.mock('./statusTracker', () => ({ agentStatus: pins }));

import { launchPromptAgent } from './promptLaunch';

beforeEach(() => {
  vi.clearAllMocks();
  createTerminalSession.mockResolvedValue({});
  settings.defaultCliId = 'codex-cli';
});

describe('starting a CLI in a project', () => {
  it('starts it in the project folder with nothing typed when there is no prompt', async () => {
    const started = await launchPromptAgent({
      projectId: 'p1',
      prompt: null,
      cliId: 'claude-code',
      origin: 'from phone',
    });

    expect(started.title).toContain('from phone');
    expect(createTerminalSession).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: started.sessionId,
        cwd: '/code/shop',
        projectId: 'p1',
        cliId: 'claude-code',
        initialInput: expect.stringMatching(/claude.*\r$/),
      }),
      null,
    );
    expect(deliverWhenReady).not.toHaveBeenCalled();
    expect(broadcastToWindows).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ projectId: 'p1', tabId: started.sessionId, cliId: 'claude-code' }),
    );
  });

  it('still sends a prompt when there is one', async () => {
    await launchPromptAgent({ projectId: 'p1', prompt: 'Do it', cliId: null, origin: 'scheduled' });

    expect(deliverWhenReady).toHaveBeenCalledWith('Do it', expect.anything());
  });

  it("uses the project's own CLI before the one from Settings", async () => {
    await launchPromptAgent({ projectId: 'p2', prompt: null, cliId: null, origin: 'from phone' });

    expect(createTerminalSession.mock.calls[0]?.[0]).toMatchObject({ cliId: 'gemini-cli' });
  });

  it('refuses a CLI it does not know and a project that has gone', async () => {
    await expect(
      launchPromptAgent({ projectId: 'p1', prompt: null, cliId: 'rm -rf /', origin: 'x' }),
    ).rejects.toThrow('Pick an AI CLI');
    await expect(
      launchPromptAgent({ projectId: 'gone', prompt: null, cliId: 'claude-code', origin: 'x' }),
    ).rejects.toThrow('not on this computer');
    expect(createTerminalSession).not.toHaveBeenCalled();
  });

  it('lets go of the tab when the terminal does not start', async () => {
    createTerminalSession.mockResolvedValue(null);

    await expect(
      launchPromptAgent({ projectId: 'p1', prompt: null, cliId: 'claude-code', origin: 'x' }),
    ).rejects.toThrow('could not start');
    expect(pins.unpin).toHaveBeenCalled();
    expect(broadcastToWindows).not.toHaveBeenCalled();
  });
});
