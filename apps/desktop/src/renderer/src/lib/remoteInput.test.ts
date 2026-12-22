import { describe, expect, it } from 'vitest';
import { createNotchCounter, keyDownEvents, keyUpEvents } from './remoteInput';

const press = (key: string, code: string, held: Partial<KeyboardEvent> = {}) => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...held,
});

describe('keys for the other computer', () => {
  it('sends typing as text, once', () => {
    expect(keyDownEvents(press('é', 'KeyE'))).toEqual([{ k: 'text', text: 'é' }]);
    expect(keyUpEvents(press('é', 'KeyE'))).toEqual([]);
  });

  it('presses and lets go of the letter of a shortcut, since no key up may follow', () => {
    const copy = press('c', 'KeyC', { metaKey: true });
    expect(keyDownEvents(copy)).toEqual([
      { k: 'key', code: 'KeyC', down: true },
      { k: 'key', code: 'KeyC', down: false },
    ]);
    expect(keyUpEvents(copy)).toEqual([]);
    expect(keyUpEvents(press('c', 'KeyC'))).toEqual([]);
  });

  it('holds other keys for as long as they are held here', () => {
    const shift = press('Shift', 'ShiftLeft');
    expect(keyDownEvents(shift)).toEqual([{ k: 'key', code: 'ShiftLeft', down: true }]);
    expect(keyUpEvents(shift)).toEqual([{ k: 'key', code: 'ShiftLeft', down: false }]);
  });
});

describe('createNotchCounter', () => {
  const scroll = (deltaY: number, deltaX = 0, deltaMode = 0) => ({ deltaX, deltaY, deltaMode });

  it('adds slow trackpad scrolling up instead of losing it', () => {
    const notches = createNotchCounter();
    const sent = Array.from({ length: 25 }, () => notches(scroll(10, -4)));
    expect(sent.reduce((sum, { dy }) => sum + dy, 0)).toBe(2);
    expect(sent.reduce((sum, { dx }) => sum + dx, 0)).toBe(-1);
  });

  it('sends a mouse wheel notch at once', () => {
    expect(createNotchCounter()(scroll(100))).toEqual({ dx: 0, dy: 1 });
    expect(createNotchCounter()(scroll(-3, 0, 1)).dy).toBe(-3);
  });

  it('starts over when the scrolling turns around', () => {
    const notches = createNotchCounter();
    notches(scroll(90));
    expect(notches(scroll(-100)).dy).toBe(-1);
  });
});
