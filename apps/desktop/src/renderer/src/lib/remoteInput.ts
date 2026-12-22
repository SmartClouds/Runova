import type { RemoteInputEvent } from '@shared/remoteProtocol';

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/** A letter, digit or sign, rather than a key such as Enter or Shift. */
function isCharacter(e: KeyPress): boolean {
  return e.key.length === 1 || e.key === 'Dead';
}

function isHeld(e: KeyPress): boolean {
  return e.ctrlKey || e.metaKey || e.altKey;
}

/**
 * What a key press sends to the other computer. Typing goes as text, so it does not depend on the
 * keyboard layout over there. A character in a shortcut goes as its key, pressed and let go at
 * once: macOS never says that a letter was let go while Cmd is down, and on any system the modifier
 * can go up first, which would leave the letter held on the other side.
 */
export function keyDownEvents(e: KeyPress): RemoteInputEvent[] {
  if (!isCharacter(e)) return [{ k: 'key', code: e.code, down: true }];
  if (isHeld(e)) {
    return [
      { k: 'key', code: e.code, down: true },
      { k: 'key', code: e.code, down: false },
    ];
  }
  return e.key === 'Dead' ? [] : [{ k: 'text', text: e.key }];
}

export function keyUpEvents(e: KeyPress): RemoteInputEvent[] {
  return isCharacter(e) ? [] : [{ k: 'key', code: e.code, down: false }];
}

/** Pixels of scrolling that make one notch of a mouse wheel. */
const PIXELS_PER_NOTCH = 100;

/**
 * Turns scrolling into whole wheel notches, which is all the other computer can do. A trackpad
 * scrolls a few pixels at a time, so what does not make a notch yet is kept for the next event.
 */
export function createNotchCounter(): (e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>) => {
  dx: number;
  dy: number;
} {
  let restX = 0;
  let restY = 0;
  const add = (rest: number, delta: number): number =>
    // Turning around starts over, so it answers at once.
    rest !== 0 && delta !== 0 && Math.sign(rest) !== Math.sign(delta) ? delta : rest + delta;
  return (e) => {
    const unit = e.deltaMode === 0 ? PIXELS_PER_NOTCH : 1;
    restX = add(restX, e.deltaX / unit);
    restY = add(restY, e.deltaY / unit);
    const dx = Math.trunc(restX);
    const dy = Math.trunc(restY);
    restX -= dx;
    restY -= dy;
    return { dx, dy };
  };
}
