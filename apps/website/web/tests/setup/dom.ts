// Imported first by the component tests, which run in jsdom: jest-dom's matchers, and a fresh
// document after each test (vitest runs without globals, so Testing Library can not clean up alone).
import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// findBy and waitFor give up after 1 s by default. The first test in a file pays for the cold
// first render of a whole page, which takes about 200 ms here but went past 1.5 s on the busy
// Linux runner. Waiting longer only lets a slow pass finish; a real failure still fails.
configure({ asyncUtilTimeout: 5_000 });

// jsdom has no ResizeObserver, which an open tooltip measures its arrow with.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
});
