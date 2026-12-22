import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAC_HELPER,
  macCommands,
  pickInputBackend,
  type ScreenGeometry,
  windowsCommands,
  x11Commands,
} from './backends';

const geometry: ScreenGeometry = { x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1.5 };

describe('picking an input backend', () => {
  it('drives Windows, macOS and X11, and says why it can not on Wayland', () => {
    expect(pickInputBackend('win32', {})).toEqual({ kind: 'windows' });
    expect(pickInputBackend('darwin', {})).toEqual({ kind: 'macos' });
    expect(pickInputBackend('linux', { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' })).toEqual({
      kind: 'x11',
    });
    expect(pickInputBackend('linux', { DISPLAY: ':1' })).toEqual({ kind: 'x11' });
    expect(
      pickInputBackend('linux', { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }),
    ).toMatchObject({
      kind: 'none',
      reason: expect.stringMatching(/Wayland/),
    });
    expect(pickInputBackend('linux', {})).toMatchObject({
      kind: 'none',
      reason: expect.stringMatching(/display/),
    });
    expect(pickInputBackend('freebsd', {})).toMatchObject({ kind: 'none' });
  });
});

describe('Windows commands', () => {
  it('moves in physical pixels and clicks where the controller pointed', () => {
    expect(windowsCommands({ k: 'down', x: 0.5, y: 0.5, button: 'left' }, geometry)).toEqual([
      'M 1440 810',
      'E 2 0',
    ]);
    expect(windowsCommands({ k: 'up', x: 1, y: 1, button: 'right' }, geometry)).toEqual([
      'M 2879 1619',
      'E 16 0',
    ]);
  });

  it('scrolls a notch at a time and types text as Unicode', () => {
    expect(windowsCommands({ k: 'wheel', x: 0, y: 0, dx: 0, dy: 1 }, geometry)).toEqual([
      `E 2048 ${0x100000000 - 120}`,
    ]);
    expect(windowsCommands({ k: 'text', text: 'hé' }, geometry)).toEqual(['T 104', 'T 233']);
    expect(windowsCommands({ k: 'key', code: 'ArrowLeft', down: false }, geometry)).toEqual([
      'K 37 3',
    ]);
    expect(windowsCommands({ k: 'key', code: 'Unknown', down: true }, geometry)).toEqual([]);
  });
});

describe('macOS commands', () => {
  const retina: ScreenGeometry = { x: 0, y: 0, width: 1440, height: 900, scaleFactor: 2 };

  it('moves in points, not pixels, from the display origin', () => {
    expect(macCommands({ k: 'move', x: 0.5, y: 0.5 }, retina)).toEqual(['M 720 450']);
    expect(macCommands({ k: 'move', x: 0, y: 0 }, { ...retina, x: -1440 })).toEqual(['M -1440 0']);
  });

  it('presses the right button at the pointer', () => {
    expect(macCommands({ k: 'down', x: 0.1, y: 0.1, button: 'right' }, retina)).toEqual([
      'M 144 90',
      'D 1 144 90',
    ]);
    expect(macCommands({ k: 'up', x: 0.1, y: 0.1, button: 'middle' }, retina)).toEqual([
      'M 144 90',
      'U 2 144 90',
    ]);
  });

  it('scrolls by lines and maps keys to macOS key codes', () => {
    expect(macCommands({ k: 'wheel', x: 0, y: 0, dx: 0, dy: 2 }, retina)).toEqual(['W -2 0']);
    expect(macCommands({ k: 'key', code: 'Enter', down: true }, retina)).toEqual(['K 36 1']);
    expect(macCommands({ k: 'key', code: 'MetaLeft', down: false }, retina)).toEqual(['K 55 0']);
    expect(macCommands({ k: 'text', text: 'a😀' }, retina)).toEqual(['T 97', 'T 128512']);
  });
});

describe('the macOS helper', () => {
  /** Runs the helper's own code with CoreGraphics stubbed, and lists what it posts. */
  function helper() {
    const posted: { type: number; clicks?: number }[] = [];
    const $ = Object.assign(() => null, {
      CGPointMake: () => null,
      CGEventCreateMouseEvent: (_source: null, type: number) => ({ type }),
      CGEventSetIntegerValueField: (event: { clicks?: number }, field: number, value: number) => {
        if (field === 1) event.clicks = value;
      },
      CGEventPost: (_tap: number, event: { type: number }) => posted.push(event),
    });
    const handle = new Function('ObjC', '$', `${MAC_HELPER}\nreturn handle;`)(
      { import: () => undefined },
      $,
    ) as (line: string) => void;
    const click = (x: number) => {
      handle(`M ${x} 10`);
      handle(`D 0 ${x} 10`);
      handle(`U 0 ${x} 10`);
    };
    return { posted, click };
  }

  afterEach(() => void vi.useRealTimers());

  it('says when a click is the second of a double click', () => {
    vi.useFakeTimers();
    const { posted, click } = helper();
    click(10);
    vi.advanceTimersByTime(200);
    click(11);
    expect(posted.map((event) => event.clicks)).toEqual([undefined, 1, 1, undefined, 2, 2]);
  });

  it('counts from one again after a while, or somewhere else', () => {
    vi.useFakeTimers();
    const { posted, click } = helper();
    click(10);
    vi.advanceTimersByTime(600);
    click(10);
    click(80);
    expect(posted.filter((event) => event.type === 1).map((event) => event.clicks)).toEqual([
      1, 1, 1,
    ]);
  });
});

describe('the letters and signs of shortcuts', () => {
  const g = geometry;
  // Win32 VK_* codes, Carbon kVK_ANSI_* codes, and X11 keysyms.
  it.each([
    ['KeyA', 0x41, 0, 0x61],
    ['KeyC', 0x43, 8, 0x63],
    ['KeyV', 0x56, 9, 0x76],
    ['KeyB', 0x42, 11, 0x62],
    ['KeyL', 0x4c, 37, 0x6c],
    ['KeyM', 0x4d, 46, 0x6d],
    ['Digit1', 0x31, 18, 0x31],
    ['Digit5', 0x35, 23, 0x35],
    ['Digit0', 0x30, 29, 0x30],
    ['Space', 0x20, 49, 0x20],
    ['Backquote', 0xc0, 50, 0x60],
    ['Quote', 0xde, 39, 0x27],
    ['Backslash', 0xdc, 42, 0x5c],
    ['BracketLeft', 0xdb, 33, 0x5b],
    ['Slash', 0xbf, 44, 0x2f],
    ['Period', 0xbe, 47, 0x2e],
  ])('knows %s on every system', (code, windows, mac, x11) => {
    const event = { k: 'key', code, down: true } as const;
    expect(windowsCommands(event, g)).toEqual([`K ${windows} 0`]);
    expect(macCommands(event, g)).toEqual([`K ${mac} 1`]);
    expect(x11Commands(event, g)).toEqual([`K ${x11} 1`]);
  });

  it('has a different macOS key for each of them', () => {
    const codes = [
      ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `Key${letter}`),
      ...[...'0123456789'].map((digit) => `Digit${digit}`),
      ...['Space', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash'],
      ...['Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash'],
    ];
    const sent = codes.map((code) => macCommands({ k: 'key', code, down: true }, g)[0]);
    expect(sent).not.toContain('K -1 1');
    expect(new Set(sent).size).toBe(codes.length);
  });
});

describe('X11 commands', () => {
  const x11: ScreenGeometry = { x: 0, y: 0, width: 2560, height: 1440, scaleFactor: 1 };

  it('moves in root window pixels and uses X button numbers', () => {
    expect(x11Commands({ k: 'move', x: 0.25, y: 0.5 }, x11)).toEqual(['M 640 720']);
    expect(x11Commands({ k: 'down', x: 0, y: 0, button: 'middle' }, x11)).toEqual([
      'M 0 0',
      'B 2 1',
    ]);
    expect(x11Commands({ k: 'up', x: 0, y: 0, button: 'right' }, x11)).toEqual(['M 0 0', 'B 3 0']);
  });

  it('scrolls with buttons 4 and 5, one click per notch', () => {
    expect(x11Commands({ k: 'wheel', x: 0, y: 0, dx: 0, dy: 2 }, x11)).toEqual([
      'B 5 1',
      'B 5 0',
      'B 5 1',
      'B 5 0',
    ]);
    expect(x11Commands({ k: 'wheel', x: 0, y: 0, dx: 0, dy: -1 }, x11)).toEqual(['B 4 1', 'B 4 0']);
  });

  it('sends keysyms for keys and code points for text', () => {
    expect(x11Commands({ k: 'key', code: 'Enter', down: true }, x11)).toEqual([`K ${0xff0d} 1`]);
    expect(x11Commands({ k: 'key', code: 'F12', down: false }, x11)).toEqual([`K ${0xffc9} 0`]);
    expect(x11Commands({ k: 'text', text: 'Ab' }, x11)).toEqual(['T 65', 'T 98']);
  });
});
