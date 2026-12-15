import { expect, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';

/**
 * A machine at 100% CPU or out of memory can cost the app its page or its GPU process. Neither may
 * close it. The GPU test goes past the sixth loss, where Chromium used to abort the whole app.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/**
 * Runs in the main window's page, through the main process: a lost page cuts Playwright's own link.
 * The reload can swap the frame out while the script runs, which rejects with "Render frame was
 * disposed". That only means the page is not up yet, so it answers null and the poll asks again.
 */
function askPage(current: LaunchedApp, script: string): Promise<unknown> {
  return current.app.evaluate(async ({ BrowserWindow }, code) => {
    const win = BrowserWindow.getAllWindows().find((one) => one.getMinimumSize()[0] === 960);
    if (!win || win.webContents.isCrashed() || win.webContents.isLoading()) return null;
    return win.webContents.executeJavaScript(code).catch(() => null);
  }, script);
}

const PAGE_IS_UP =
  'Boolean(window.runova) && document.getElementById("root").childElementCount > 0';

test('the window loads its page again after the page was lost', async () => {
  launched = await launchApp({ settings: {} });
  const current = launched;
  await expect.poll(() => askPage(current, PAGE_IS_UP)).toBe(true);
  await askPage(current, 'window.beforeTheCrash = true');

  await current.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((one) => one.getMinimumSize()[0] === 960)
      ?.webContents.forcefullyCrashRenderer();
  });

  await expect
    .poll(() => askPage(current, `!window.beforeTheCrash && ${PAGE_IS_UP}`), { timeout: 60_000 })
    .toBe(true);
});

test('the app stays open however often its GPU process is lost', async () => {
  test.skip(process.platform !== 'win32', 'other systems keep the fallback Chromium has');
  test.setTimeout(300_000);
  launched = await launchApp({ settings: {} });
  const current = launched;
  await expect.poll(() => askPage(current, PAGE_IS_UP)).toBe(true);
  const mainPid = await current.app.evaluate(() => process.pid);

  const lost = new Set<number>();
  while (lost.size < 8) {
    let pid = 0;
    await expect
      .poll(
        async () => {
          pid = await current.app.evaluate(
            ({ app }) => app.getAppMetrics().find((one) => one.type === 'GPU')?.pid ?? 0,
          );
          return pid !== 0 && !lost.has(pid);
        },
        { timeout: 60_000 },
      )
      .toBe(true);
    lost.add(pid);
    process.kill(pid);
  }

  expect(await current.app.evaluate(() => process.pid)).toBe(mainPid);
  await expect.poll(() => askPage(current, PAGE_IS_UP)).toBe(true);
});

test('the main process goes ahead of other work, and what it starts does not', async () => {
  test.skip(process.platform !== 'win32', 'raising a priority takes root elsewhere');
  launched = await launchApp({ settings: {} });
  const { main, child } = await launched.app.evaluate(async () => {
    const { constants, getPriority } = process.getBuiltinModule('node:os');
    const { spawn } = process.getBuiltinModule('node:child_process');
    const started = spawn('cmd.exe', ['/d', '/c', 'pause'], { windowsHide: true });
    await new Promise((resolve) => started.once('spawn', resolve));
    const { PRIORITY_ABOVE_NORMAL, PRIORITY_NORMAL } = constants.priority;
    const result = {
      main: getPriority() === PRIORITY_ABOVE_NORMAL,
      child: getPriority(started.pid) === PRIORITY_NORMAL,
    };
    started.kill();
    return result;
  });
  expect({ main, child }).toEqual({ main: true, child: true });
});

test('the restart for a broken graphics driver draws the app in software', async () => {
  launched = await launchApp({ settings: {}, args: ['--runova-software-rendering'] });
  const current = launched;
  await expect.poll(() => askPage(current, PAGE_IS_UP)).toBe(true);
  expect(
    await current.app.evaluate(({ app }) => app.getGPUFeatureStatus().gpu_compositing),
  ).toContain('disabled');
});
