import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach } from 'vitest';

// findBy and waitFor give up after 1 s by default, and a screen that loads its first data and a lazy
// part went past that on the busy Linux runner. Waiting longer only lets a slow pass finish; a real
// failure still fails.
configure({ asyncUtilTimeout: 5_000 });

// Messages are kept outside the tree, so one of a test would be seen by the next.
afterEach(() => {
  toast.dismiss();
  cleanup();
});

// What jsdom has none of, and the menus and lists ask for.
class Observer {
  observe = (): void => undefined;
  unobserve = (): void => undefined;
  disconnect = (): void => undefined;
}
globalThis.ResizeObserver ??= Observer as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => undefined;
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => undefined;
