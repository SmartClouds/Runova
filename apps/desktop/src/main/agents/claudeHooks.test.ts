import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ userData: '' }));

vi.mock('electron', () => ({ app: { getPath: () => state.userData } }));
vi.mock('../notifications/hookServer', () => ({
  portFilePath: () => join(state.userData, 'data', 'hook-server.json'),
}));
// The hooks are only written when node answers on PATH, which is not what these tests are about.
vi.mock('node:child_process', () => ({
  execFile: (_file: string, _args: string[], _options: object, done: (error: null) => void) =>
    done(null),
}));

interface Hook {
  command: string;
  timeout: number;
}

/** Every status hook in a generated settings file, by event. */
function statusHooks(path: string | null): Record<string, Hook> {
  const { hooks } = JSON.parse(readFileSync(path as string, 'utf8')) as {
    hooks: Record<string, { hooks: Hook[] }[]>;
  };
  return Object.fromEntries(
    Object.entries(hooks)
      .map(([event, groups]) => [event, groups[0].hooks[0]] as const)
      .filter(([, hook]) => hook.command.includes('agent-event.cjs')),
  );
}

beforeEach(() => {
  state.userData = mkdtempSync(join(tmpdir(), 'claude-hooks-'));
  vi.resetModules();
});

afterEach(() => {
  rmSync(state.userData, { recursive: true, force: true });
});

describe('status hook time limits', () => {
  it('leaves a busy machine time to start node, so Claude Code does not report a timeout', async () => {
    const { claudeHookSettingsPath } = await import('./claudeHooks');
    const hooks = statusHooks(await claudeHookSettingsPath());
    expect(Object.fromEntries(Object.entries(hooks).map(([k, h]) => [k, h.timeout]))).toEqual({
      SessionStart: 30,
      UserPromptSubmit: 30,
      Notification: 30,
      Stop: 30,
      SessionEnd: 5,
    });
  });

  it('gives a Relay leg the same limits', async () => {
    const { claudeRelaySettingsPath } = await import('./claudeHooks');
    const hooks = statusHooks(await claudeRelaySettingsPath());
    expect(Object.fromEntries(Object.entries(hooks).map(([k, h]) => [k, h.timeout]))).toEqual({
      SessionStart: 30,
      UserPromptSubmit: 30,
      Notification: 30,
      SessionEnd: 5,
    });
  });
});
