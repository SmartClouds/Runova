import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type KeepRunningDeps,
  keepRunningUnderLoad,
  reloadPageWhenLost,
  SOFTWARE_RENDERING_FLAG,
  watchForBrokenGpu,
} from './keepRunning';

function fakeDeps(overrides: Partial<KeepRunningDeps> = {}) {
  return {
    platform: 'win32' as NodeJS.Platform,
    argv: ['Runova.exe'],
    appendSwitch: vi.fn(),
    disableHardwareAcceleration: vi.fn(),
    raisePriority: vi.fn(),
    ...overrides,
  };
}

describe('keepRunningUnderLoad', () => {
  it('lifts the limit on lost GPU processes and raises the priority on Windows', () => {
    const deps = fakeDeps();
    keepRunningUnderLoad(deps);

    expect(deps.appendSwitch).toHaveBeenCalledExactlyOnceWith('disable-gpu-process-crash-limit');
    expect(deps.raisePriority).toHaveBeenCalledOnce();
    expect(deps.disableHardwareAcceleration).not.toHaveBeenCalled();
  });

  it.each(['linux', 'darwin'] as const)('leaves Chromium as it is on %s', (platform) => {
    const deps = fakeDeps({ platform });
    keepRunningUnderLoad(deps);

    expect(deps.appendSwitch).not.toHaveBeenCalled();
    expect(deps.raisePriority).not.toHaveBeenCalled();
  });

  it('starts anyway when Windows refuses the priority', () => {
    const deps = fakeDeps({
      raisePriority: vi.fn(() => {
        throw new Error('EPERM');
      }),
    });
    expect(() => keepRunningUnderLoad(deps)).not.toThrow();
  });

  it('draws in software when a broken GPU made it restart', () => {
    const deps = fakeDeps({ argv: ['Runova.exe', SOFTWARE_RENDERING_FLAG] });
    keepRunningUnderLoad(deps);
    expect(deps.disableHardwareAcceleration).toHaveBeenCalledOnce();
  });
});

describe('watchForBrokenGpu', () => {
  function setup(platform: NodeJS.Platform = 'win32', argv = ['Runova.exe', 'runova://open']) {
    const app = new EventEmitter();
    const win = new EventEmitter();
    const relaunch = vi.fn();
    watchForBrokenGpu(win as unknown as BrowserWindow, { app, platform, argv, relaunch });
    const lose = (type = 'GPU') => app.emit('child-process-gone', {}, { type, reason: 'crashed' });
    return { app, win, relaunch, lose };
  }

  it('restarts in software when the GPU dies three times before the first paint', () => {
    const { relaunch, lose } = setup();
    lose();
    lose();
    expect(relaunch).not.toHaveBeenCalled();
    lose();
    lose();
    expect(relaunch).toHaveBeenCalledExactlyOnceWith(['runova://open', SOFTWARE_RENDERING_FLAG]);
  });

  it('never restarts once the window has painted', () => {
    const { app, win, relaunch, lose } = setup();
    lose();
    lose();
    win.emit('ready-to-show');
    for (let i = 0; i < 20; i += 1) lose();
    expect(relaunch).not.toHaveBeenCalled();
    expect(app.listenerCount('child-process-gone')).toBe(0);
  });

  it('ignores other helper processes', () => {
    const { relaunch, lose } = setup();
    for (let i = 0; i < 5; i += 1) lose('Utility');
    expect(relaunch).not.toHaveBeenCalled();
  });

  it('does not restart a second time when software drawing fails too', () => {
    const { relaunch, lose } = setup('win32', ['Runova.exe', SOFTWARE_RENDERING_FLAG]);
    for (let i = 0; i < 5; i += 1) lose();
    expect(relaunch).not.toHaveBeenCalled();
  });

  it('leaves the fallback to Chromium elsewhere', () => {
    const { relaunch, lose } = setup('linux');
    for (let i = 0; i < 5; i += 1) lose();
    expect(relaunch).not.toHaveBeenCalled();
  });

  it('stops watching when the window closes', () => {
    const { app, win } = setup();
    win.emit('closed');
    expect(app.listenerCount('child-process-gone')).toBe(0);
  });
});

describe('reloadPageWhenLost', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const contents = Object.assign(new EventEmitter(), { reload: vi.fn() });
    let destroyed = false;
    const win = { webContents: contents, isDestroyed: () => destroyed };
    reloadPageWhenLost(win as unknown as BrowserWindow);
    return {
      reload: contents.reload,
      lose: (reason: string) => contents.emit('render-process-gone', {}, { reason }),
      destroy: () => {
        destroyed = true;
      },
    };
  }

  it.each(['crashed', 'oom', 'killed'])('loads the page again after it was %s', (reason) => {
    const { reload, lose } = setup();
    lose(reason);
    vi.advanceTimersByTime(1_000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does nothing when the page ended normally', () => {
    const { reload, lose } = setup();
    lose('clean-exit');
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits longer between tries when the page keeps dying, and keeps trying', () => {
    const { reload, lose } = setup();
    for (let i = 0; i < 3; i += 1) {
      lose('oom');
      vi.advanceTimersByTime(1_000);
    }
    expect(reload).toHaveBeenCalledTimes(3);

    lose('oom');
    vi.advanceTimersByTime(1_000);
    expect(reload).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(9_000);
    expect(reload).toHaveBeenCalledTimes(4);

    // A quiet minute later it is quick again.
    vi.advanceTimersByTime(60_000);
    lose('oom');
    vi.advanceTimersByTime(1_000);
    expect(reload).toHaveBeenCalledTimes(5);
  });

  it('leaves a window that closed in the meantime alone', () => {
    const { reload, lose, destroy } = setup();
    lose('crashed');
    destroy();
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
  });
});
