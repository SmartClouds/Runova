import { constants, setPriority } from 'node:os';
import { app, type BrowserWindow } from 'electron';
import { allowQuit } from './quitGuard';

/**
 * Keeps the app open when the machine is at 100% CPU or short on memory. Answers come late then,
 * and Chromium's helper processes can be lost, but neither is a reason to close: the app waits,
 * starts the lost part again and carries on.
 */

/** Put on the command line of the restart `watchForBrokenGpu` does, for that one run. */
export const SOFTWARE_RENDERING_FLAG = '--runova-software-rendering';

/** Chromium itself gives up on the graphics card after this many losses. */
const GPU_LOSSES_BEFORE_SOFTWARE = 3;

const RELOAD_DELAY_MS = 500;
/** Past RELOADS_BEFORE_WAITING quick reloads in RELOAD_WINDOW_MS, each next one waits this long. */
const SLOW_RELOAD_DELAY_MS = 10_000;
const RELOADS_BEFORE_WAITING = 3;
const RELOAD_WINDOW_MS = 60_000;

export interface KeepRunningDeps {
  platform: NodeJS.Platform;
  argv: readonly string[];
  appendSwitch(name: string): void;
  disableHardwareAcceleration(): void;
  raisePriority(): void;
}

const liveDeps: KeepRunningDeps = {
  platform: process.platform,
  argv: process.argv,
  appendSwitch: (name) => app.commandLine.appendSwitch(name),
  disableHardwareAcceleration: () => app.disableHardwareAcceleration(),
  raisePriority: () => setPriority(constants.priority.PRIORITY_ABOVE_NORMAL),
};

/** Has to run before the app is ready, since Chromium reads its switches once. */
export function keepRunningUnderLoad(deps: KeepRunningDeps = liveDeps): void {
  if (deps.argv.includes(SOFTWARE_RENDERING_FLAG)) deps.disableHardwareAcceleration();

  // Windows only. Linux machines without a graphics card rely on the fallback this switch turns
  // off, and raising a priority takes root on Linux and macOS.
  if (deps.platform !== 'win32') return;

  // Chromium aborts the whole app ("GPU process isn't usable. Goodbye.") when its GPU process is
  // lost about six times, with no dialog and nothing in the Windows event log. With this switch
  // it starts the process again every time.
  deps.appendSwitch('disable-gpu-process-crash-limit');

  try {
    // The main process is what answers Windows for every window. It does little work of its own,
    // so going ahead of a build costs the build nothing. Windows does not pass this priority on
    // to child processes, so shells and agent CLIs stay at normal.
    deps.raisePriority();
  } catch {
    // Some managed machines refuse it. The app runs the same, only slower to answer under load.
  }
}

interface BrokenGpuDeps {
  app: Pick<NodeJS.EventEmitter, 'on' | 'removeListener'>;
  platform: NodeJS.Platform;
  argv: readonly string[];
  relaunch(args: string[]): void;
}

const liveBrokenGpuDeps: BrokenGpuDeps = {
  app,
  platform: process.platform,
  argv: process.argv,
  relaunch: (args) => {
    allowQuit();
    app.relaunch({ args });
    app.quit();
  },
};

/**
 * The crash limit switch also turns off Chromium's own move to software drawing, which a machine
 * with a broken graphics driver needs to show anything at all. So when the GPU process keeps
 * dying before the first window has painted, the app starts once more and draws in software.
 * After the first paint the graphics card is known to work, and the app never restarts itself.
 */
export function watchForBrokenGpu(
  win: BrowserWindow,
  deps: BrokenGpuDeps = liveBrokenGpuDeps,
): void {
  if (deps.platform !== 'win32' || deps.argv.includes(SOFTWARE_RENDERING_FLAG)) return;
  let losses = 0;
  const stop = (): void => {
    deps.app.removeListener('child-process-gone', onGone);
  };
  const onGone = (_event: unknown, details: { type: string }): void => {
    if (details.type !== 'GPU') return;
    losses += 1;
    if (losses < GPU_LOSSES_BEFORE_SOFTWARE) return;
    stop();
    deps.relaunch([...deps.argv.slice(1), SOFTWARE_RENDERING_FLAG]);
  };
  deps.app.on('child-process-gone', onGone);
  win.once('ready-to-show', stop);
  win.once('closed', stop);
}

/**
 * Loads the window's page again when its process was lost, which otherwise leaves an empty window
 * that looks like the app died. Terminals live outside the page, so it picks them up again. A
 * page that keeps dying (no memory left) is tried less often, but never given up on.
 */
export function reloadPageWhenLost(win: BrowserWindow): void {
  let recent: number[] = [];
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    const now = Date.now();
    recent = recent.filter((at) => now - at < RELOAD_WINDOW_MS);
    const delay = recent.length < RELOADS_BEFORE_WAITING ? RELOAD_DELAY_MS : SLOW_RELOAD_DELAY_MS;
    recent.push(now);
    setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.reload();
    }, delay);
  });
}
