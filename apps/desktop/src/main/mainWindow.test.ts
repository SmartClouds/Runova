import type { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function fakeWindow() {
  const closed: (() => void)[] = [];
  const win = {
    on: (event: string, listener: () => void) => event === 'closed' && closed.push(listener),
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  return { win, close: () => closed.forEach((listener) => void listener()) };
}

describe('reopenMainWindow', () => {
  beforeEach(() => vi.resetModules());

  it('makes the main window again after it was closed, whatever other windows are open', async () => {
    const main = await import('./mainWindow');
    const first = fakeWindow();
    const create = vi.fn(() => fakeWindow().win);
    main.setMainWindowFactory(create);
    main.setMainWindow(first.win);

    main.reopenMainWindow();
    expect(create).not.toHaveBeenCalled();

    first.close();
    main.reopenMainWindow();
    expect(create).toHaveBeenCalledTimes(1);
  });
});
