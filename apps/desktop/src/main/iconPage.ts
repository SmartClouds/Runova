import { BrowserWindow } from 'electron';

/**
 * Draws a picture the way the app's own pages do, for the formats `nativeImage` cannot read
 * (SVG, WebP, most .ico files, AVIF). A phone only decodes PNG and JPEG, so a project whose logo
 * is one of these used to show the bare folder glyph there while the desktop showed the logo.
 *
 * One hidden page does the drawing and is closed again after a quiet spell, so the memory a
 * renderer holds is spent only while a phone is reading the project list. The page has no
 * preload and no Node, sits in a session of its own and loads nothing but `about:blank`; the
 * picture goes in as an `<img>`, where an SVG runs no script and fetches nothing.
 */

/**
 * How long the page is kept after its last drawing: long enough for one project list, short
 * enough that it never stands in for a real window (macOS reopens the main window on a dock
 * click only when no window is left).
 */
const IDLE_CLOSE_MS = 3_000;
/** A picture that has not drawn by now is treated as one that will not. */
const DRAW_TIMEOUT_MS = 10_000;

let page: Promise<BrowserWindow> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let drawing = 0;

async function openPage(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    show: false,
    width: 128,
    height: 128,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'runova-icon-drawing',
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('closed', () => {
    page = null;
  });
  await win.loadURL('about:blank');
  return win;
}

function closePage(): void {
  const closing = page;
  page = null;
  void closing?.then((win) => {
    if (!win.isDestroyed()) win.destroy();
  });
}

function scheduleClose(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (drawing === 0) closePage();
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

/**
 * Runs in the page: decodes the picture and draws it so its longer side is `box` pixels. A
 * bitmap is never blown up past its own size, a vector is drawn at the full box so it stays sharp.
 * It waits on `onload` and `onerror` rather than `img.decode()`, which in a hidden page never
 * settles for a picture that does not decode.
 */
const DRAW_SCRIPT = `async (src, box) => {
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('The picture does not decode.'));
    img.src = src;
  });
  const vector = src.startsWith('data:image/svg+xml');
  const width = img.naturalWidth || box;
  const height = img.naturalHeight || box;
  const scale = vector ? box / Math.max(width, height) : Math.min(1, box / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}`;

/**
 * The picture as a PNG data URL whose longer side is at most `box` pixels, or null when the page
 * cannot decode it either.
 */
export async function drawIconInPage(dataUrl: string, box: number): Promise<string | null> {
  drawing += 1;
  try {
    page ??= openPage().catch((error: unknown) => {
      page = null;
      throw error;
    });
    const win = await page;
    const script = `(${DRAW_SCRIPT})(${JSON.stringify(dataUrl)}, ${Number(box)})`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), DRAW_TIMEOUT_MS);
    });
    const drawn = await Promise.race([
      win.webContents.executeJavaScript(script, true) as Promise<unknown>,
      timeout,
    ]).finally(() => clearTimeout(timer));
    return typeof drawn === 'string' && drawn.startsWith('data:image/png;base64,') ? drawn : null;
  } catch {
    // A picture that does not decode fails in the page: there is nothing to draw.
    return null;
  } finally {
    drawing -= 1;
    scheduleClose();
  }
}

/** Closes the page now, for tests and for quitting. */
export function closeIconPage(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  closePage();
}
