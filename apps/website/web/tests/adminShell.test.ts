// @vitest-environment jsdom
import './setup/dom';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setUpAdminShell } from '../src/components/admin/shell';

let widen: (matches: boolean) => void;

// The parts of AdminLayout.astro the script works with.
const MARKUP = `
  <a href="#main" data-admin-behind>Skip to content</a>
  <div data-admin-behind>
    <button type="button" data-admin-open aria-label="Open menu" aria-expanded="false">=</button>
  </div>
  <div data-admin-backdrop hidden></div>
  <div data-admin-sidebar>
    <button type="button" data-admin-close aria-label="Close menu">x</button>
    <nav aria-label="Admin"><a href="/admin/news">News</a></nav>
  </div>
  <main data-admin-behind><button type="button">In the page</button></main>
`;

beforeEach(() => {
  const listeners: (() => void)[] = [];
  const query = {
    matches: false,
    addEventListener: (_: string, listener: () => void) => listeners.push(listener),
  };
  widen = (matches) => {
    query.matches = matches;
    for (const listener of listeners) listener();
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query),
  );
  document.body.innerHTML = MARKUP;
});

/** What the shell hung on the document, which every test shares. */
const onDocument = new Set<[string, EventListenerOrEventListenerObject]>();

afterEach(() => {
  for (const [type, listener] of onDocument) document.removeEventListener(type, listener);
  onDocument.clear();
  document.body.removeAttribute('style');
});

/** Sets the shell up, noting its document listeners so the next test starts without them. */
function setUp() {
  const add = document.addEventListener.bind(document);
  const spy = vi
    .spyOn(document, 'addEventListener')
    .mockImplementation((type, listener, options) => {
      onDocument.add([type, listener]);
      add(type, listener, options);
    });
  setUpAdminShell(document);
  spy.mockRestore();
}

const sidebar = () => document.querySelector('[data-admin-sidebar]') as HTMLElement;
const backdrop = () => document.querySelector('[data-admin-backdrop]') as HTMLElement;
const behind = () => [...document.querySelectorAll('[data-admin-behind]')];
const opener = () => screen.getByRole('button', { name: 'Open menu' });

function expectClosed() {
  expect(sidebar()).not.toHaveAttribute('data-open');
  expect(sidebar()).not.toHaveAttribute('role');
  expect(backdrop().hidden).toBe(true);
  expect(opener()).toHaveAttribute('aria-expanded', 'false');
  for (const element of behind()) expect(element).not.toHaveAttribute('inert');
  expect(document.body.style.overflow).toBe('');
}

describe('the admin drawer', () => {
  it('opens as a dialog, takes focus and shuts off the page behind it', async () => {
    const user = userEvent.setup();
    setUp();

    await user.click(opener());

    expect(screen.getByRole('dialog', { name: 'Admin menu' })).toBe(sidebar());
    expect(sidebar()).toHaveAttribute('data-open');
    expect(sidebar()).toHaveAttribute('aria-modal', 'true');
    expect(backdrop().hidden).toBe(false);
    expect(opener()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveFocus();
    expect(behind()).toHaveLength(3);
    for (const element of behind()) expect(element).toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('hidden');
  });

  it.each([
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    [
      'the close button',
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Close menu' })),
    ],
    ['the backdrop', (user: ReturnType<typeof userEvent.setup>) => user.click(backdrop())],
  ])('closes on %s and gives focus back to the menu button', async (_, dismiss) => {
    const user = userEvent.setup();
    setUp();
    await user.click(opener());

    await dismiss(user);

    expectClosed();
    expect(opener()).toHaveFocus();
  });

  it('lets go when the window grows to where the sidebar is a column', async () => {
    const user = userEvent.setup();
    setUp();
    await user.click(opener());

    widen(true);

    expectClosed();
  });

  it('leaves Escape alone while it is closed, and does nothing on a page without a menu', async () => {
    const user = userEvent.setup();
    setUp();
    screen.getByRole('button', { name: 'In the page' }).focus();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'In the page' })).toHaveFocus();

    document.body.innerHTML = '<main>Signed out</main>';
    expect(() => setUpAdminShell(document)).not.toThrow();
  });
});
