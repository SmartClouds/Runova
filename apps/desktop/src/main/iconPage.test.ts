import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakePage {
  options: { show: boolean; webPreferences: Record<string, unknown> };
  destroyed: boolean;
  loaded: string[];
  scripts: string[];
  openHandler: (() => { action: string }) | null;
  navigate: ((event: { preventDefault: () => void }) => void) | null;
}

const pages = vi.hoisted(() => [] as FakePage[]);
const answer = vi.hoisted(() => ({
  next: async (): Promise<unknown> => 'data:image/png;base64,iVBORw0KGgo=',
}));

vi.mock('electron', () => {
  class BrowserWindow {
    readonly page: FakePage;
    private closed: (() => void) | null = null;
    readonly webContents;

    constructor(options: FakePage['options']) {
      this.page = {
        options,
        destroyed: false,
        loaded: [],
        scripts: [],
        openHandler: null,
        navigate: null,
      };
      pages.push(this.page);
      const page = this.page;
      this.webContents = {
        setWindowOpenHandler: (handler: () => { action: string }) => {
          page.openHandler = handler;
        },
        on: (event: string, listener: FakePage['navigate']) => {
          if (event === 'will-navigate') page.navigate = listener;
        },
        executeJavaScript: (script: string) => {
          page.scripts.push(script);
          return answer.next();
        },
      };
    }

    on(event: string, listener: () => void): this {
      if (event === 'closed') this.closed = listener;
      return this;
    }

    async loadURL(url: string): Promise<void> {
      this.page.loaded.push(url);
    }

    isDestroyed(): boolean {
      return this.page.destroyed;
    }

    destroy(): void {
      this.page.destroyed = true;
      this.closed?.();
    }
  }
  return { BrowserWindow };
});

const { closeIconPage, drawIconInPage } = await import('./iconPage');

const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';

beforeEach(() => {
  pages.length = 0;
  answer.next = async () => 'data:image/png;base64,iVBORw0KGgo=';
});

afterEach(() => {
  closeIconPage();
  vi.useRealTimers();
});

describe('drawIconInPage', () => {
  it('draws in a hidden, sandboxed page that loads nothing but a blank document', async () => {
    expect(await drawIconInPage(SVG, 96)).toBe('data:image/png;base64,iVBORw0KGgo=');

    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page.options.show).toBe(false);
    expect(page.options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    expect(page.options.webPreferences.preload).toBeUndefined();
    expect(page.loaded).toEqual(['about:blank']);
    expect(page.openHandler?.()).toEqual({ action: 'deny' });
    const prevent = vi.fn();
    page.navigate?.({ preventDefault: prevent });
    expect(prevent).toHaveBeenCalled();
  });

  it('hands the picture to the page as data, never as code', async () => {
    const hostile = 'data:image/svg+xml;base64,"); require("child_process"); ("';

    await drawIconInPage(hostile, 64);

    expect(pages[0].scripts[0]).toContain(JSON.stringify(hostile));
    expect(pages[0].scripts[0]).toMatch(/, 64\)$/);
  });

  it('keeps one page for many pictures and closes it after a quiet spell', async () => {
    vi.useFakeTimers();

    await Promise.all([drawIconInPage(SVG, 96), drawIconInPage(SVG, 64)]);
    await drawIconInPage(SVG, 96);
    expect(pages).toHaveLength(1);
    expect(pages[0].scripts).toHaveLength(3);

    vi.advanceTimersByTime(2_500);
    expect(pages[0].destroyed).toBe(false);
    vi.advanceTimersByTime(1_000);
    await vi.waitFor(() => expect(pages[0].destroyed).toBe(true));

    await drawIconInPage(SVG, 96);
    expect(pages).toHaveLength(2);
  });

  it('gives null for a picture the page can not decode', async () => {
    answer.next = async () => {
      throw new Error('EncodingError: The source image cannot be decoded.');
    };

    expect(await drawIconInPage('data:image/avif;base64,AAAA', 96)).toBeNull();
  });

  it('gives null for anything but a PNG data URL back', async () => {
    answer.next = async () => 'data:text/html;base64,PGI+';
    expect(await drawIconInPage(SVG, 96)).toBeNull();

    answer.next = async () => 42;
    expect(await drawIconInPage(SVG, 96)).toBeNull();
  });

  it('gives up on a picture that never finishes drawing', async () => {
    vi.useFakeTimers();
    answer.next = () => new Promise(() => undefined);

    const drawing = drawIconInPage(SVG, 96);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await drawing).toBeNull();
  });
});
