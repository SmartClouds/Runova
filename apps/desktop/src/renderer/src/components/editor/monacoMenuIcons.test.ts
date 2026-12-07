import { beforeEach, describe, expect, it } from 'vitest';
import { installMonacoMenuIcons } from './monacoMenuIcons';

/** The icon a row of Monaco's right-click menu would get for this label, '' when it has none. */
function iconFor(label: string): string {
  document.body.innerHTML =
    '<div class="context-view monaco-menu-container"><div class="monaco-menu">' +
    '<a class="action-menu-item"><span class="action-label"></span></a></div></div>';
  const row = document.querySelector('.action-label') as HTMLElement;
  row.setAttribute('aria-label', label);
  const sheet = document.querySelector<HTMLStyleElement>('style#monaco-menu-icons')?.sheet;
  const rules = Array.from(sheet?.cssRules ?? []) as CSSStyleRule[];
  const rule = rules.find((r) => row.matches(r.selectorText));
  return rule?.style.getPropertyValue('--monaco-menu-icon') ?? '';
}

describe('the icons in Monaco right-click menus', () => {
  beforeEach(() => installMonacoMenuIcons());

  it.each([
    // The git diff's own line actions.
    'Discard Selected Lines',
    'Stage Selected Lines',
    'Unstage Selected Lines',
    // What every editor offers.
    'Change All Occurrences',
    'Cut',
    'Copy',
    'Paste',
    'Command Palette',
    // What a file with language support adds, with the Peek submenu.
    'Go to Definition',
    'Go to Declaration',
    'Go to Type Definition',
    'Go to Implementations',
    'Go to References',
    'Go to Symbol...',
    'Peek',
    'Peek Definition',
    'Peek Declaration',
    'Peek Type Definition',
    'Peek Implementations',
    'Peek References',
    'Rename Symbol',
    'Format Document',
    'Format Selection',
    'Refactor...',
    'Source Action...',
    // The menu on a removed line in the inline diff view.
    'Copy deleted line',
    'Copy deleted lines',
    'Copy deleted line (12)',
    'Copy changed line',
    'Copy changed lines',
    'Copy changed line (3)',
    'Revert this change',
  ])('gives "%s" an icon', (label) => {
    expect(iconFor(label)).toMatch(/^url\("data:image\/svg\+xml,/);
  });

  it('tells items apart by their whole label', () => {
    expect(iconFor('Cut')).not.toBe(iconFor('Copy'));
    expect(iconFor('Copy')).not.toBe(iconFor('Paste'));
    expect(iconFor('Cut the rope')).toBe('');
  });

  it('adds one style sheet however often it is installed', () => {
    installMonacoMenuIcons();
    installMonacoMenuIcons();
    expect(document.querySelectorAll('style#monaco-menu-icons')).toHaveLength(1);
  });
});
