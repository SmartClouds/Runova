// @vitest-environment jsdom
import './setup/dom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppSelect } from '../src/components/account/fields';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import { NativeSelect } from '../src/components/ui/native-select';

// jsdom swaps in its own URL, which node:url refuses, so paths are joined from the test's folder.
const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8');

/** Every innermost rule of a stylesheet: its selectors and its declarations. */
const rules = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: (match[1] ?? '').split(',').map((s) => s.trim().replace(/\s+/g, ' ')),
    declarations: new Map(
      (match[2] ?? '')
        .split(/;(?![^(]*\))/)
        .map((line) => line.split(/:(.*)/s))
        .filter((parts) => parts.length > 1)
        .map(([name, value]) => [name?.trim() ?? '', (value ?? '').replace(/\s+/g, ' ').trim()]),
    ),
  }));

const declarationsOf = (css: string, selector: string) =>
  new Map(
    rules(css)
      .filter((rule) => rule.selectors.includes(selector))
      .flatMap((rule) => [...rule.declarations]),
  );

describe('select lists', () => {
  it('draws the open list of both selects as the app does', () => {
    render(
      <>
        <NativeSelect aria-label="Admin">
          <option>One</option>
        </NativeSelect>
        <AppSelect aria-label="Account">
          <option>One</option>
        </AppSelect>
      </>,
    );

    expect(screen.getByRole('combobox', { name: 'Admin' }).className).toContain('app-select');
    expect(screen.getByRole('combobox', { name: 'Account' }).className).toContain('app-select');
  });

  it("gives the list the surface of the app's menus", () => {
    const app = read('../../../desktop/src/renderer/src/index.css');
    // The site is Dark only, so it takes the app's menu surface as Dark overrides it.
    const menu = new Map([
      ...declarationsOf(app, '.overlay-surface'),
      ...declarationsOf(app, '.dark .overlay-surface'),
    ]);
    const list = declarationsOf(read('../src/styles/global.css'), '.app-select::picker(select)');

    for (const name of ['border', 'background-color', 'backdrop-filter', 'box-shadow']) {
      expect(menu.get(name), `the app declares ${name}`).toBeDefined();
      expect(list.get(name), name).toBe(menu.get(name));
    }
  });

  it('leaves Escape in an open list to the list, so the dialog around it stays', () => {
    render(
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>Rotate the secret?</AlertDialogTitle>
          <AlertDialogDescription>Choose how long the old key works.</AlertDialogDescription>
          <NativeSelect aria-label="The old key keeps working">
            <option>One hour</option>
          </NativeSelect>
        </AlertDialogContent>
      </AlertDialog>,
    );
    const select = screen.getByRole('combobox') as HTMLSelectElement;

    // With the list open the focus, and so the key, is on one of its options.
    fireEvent.keyDown(select.options[0] as HTMLOptionElement, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeNull();

    // With the list closed the key is the dialog's again.
    fireEvent.keyDown(select, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
