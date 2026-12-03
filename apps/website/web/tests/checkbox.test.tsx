// @vitest-environment jsdom
import './setup/dom';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AppCheckbox } from '../src/components/account/fields';
import { Checkbox } from '../src/components/ui/checkbox';

/**
 * Every checkbox on the site is the app's (docs/website/design.md, Checkboxes): a real input that
 * `.checkbox` in global.css draws, through `Checkbox` in React or the class in Astro markup.
 */

// jsdom swaps in its own URL, which node:url refuses, so paths are joined from the test's folder.
const src = join(import.meta.dirname, '../src');
const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8');
const COMPONENT = join('components', 'ui', 'checkbox.tsx');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(astro|tsx)$/.test(name) ? [path] : [];
  });
}

/** The line of each `<input type="checkbox">` that does not take the shared class. */
function plainCheckboxes(text: string): number[] {
  return [...text.matchAll(/<input\b(?:=>|[^>])*>/g)]
    .filter((match) => /type=["']checkbox["']/.test(match[0]))
    .filter((match) => !/class=\{box\}|class(Name)?="[^"]*\bcheckbox\b/.test(match[0]))
    .map((match) => text.slice(0, match.index).split('\n').length);
}

describe('Checkbox', () => {
  it('is a real checkbox with the shared look', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox aria-label="Highlight" className="mt-0.5" onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Highlight' });

    expect(box).toHaveClass('checkbox', 'mt-0.5');
    await user.click(box);
    expect(box).toBeChecked();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('hands its ref the input, so a grid can set it half picked', () => {
    const ref = createRef<HTMLInputElement>();
    render(<Checkbox ref={ref} aria-label="Select all" />);

    expect(ref.current).toBe(screen.getByRole('checkbox'));
  });

  it('is what the account panel draws', () => {
    expect(AppCheckbox).toBe(Checkbox);
  });
});

describe('checkboxes on the site', () => {
  it('are all drawn the shared way', () => {
    const found = files(src)
      .filter((file) => relative(src, file) !== COMPONENT)
      .flatMap((file) =>
        plainCheckboxes(readFileSync(file, 'utf8')).map((line) => `${relative(src, file)}:${line}`),
      );
    expect(found).toEqual([]);
  });

  it('the scan catches what it is meant to catch', () => {
    for (const bad of [
      '<input type="checkbox" />',
      '<input\n  type="checkbox"\n  className="size-4 accent-primary"\n/>',
      '<input type="checkbox" onChange={(e) => go(e)} />',
    ]) {
      expect(plainCheckboxes(bad), bad).not.toEqual([]);
    }
    for (const good of [
      '<input type="checkbox" class={box} />',
      '<input type="checkbox" className="checkbox mt-1" />',
      '<input type="radio" />',
      'form.querySelectorAll<HTMLInputElement>(\'input[type="checkbox"]\')',
    ]) {
      expect(plainCheckboxes(good), good).toEqual([]);
    }
  });

  it('the news chips take the class', () => {
    expect(read('../src/components/news/NewsFilters.astro')).toMatch(/const box = 'checkbox /);
  });

  it('are drawn with the app checkbox values', () => {
    const app = read('../../../desktop/src/renderer/src/components/ui/checkbox.tsx');
    const css = read('../src/styles/global.css');
    const layer = css.slice(
      css.indexOf('.checkbox {'),
      css.indexOf('/* The list every select on the site opens'),
    );
    for (const [inApp, onSite] of [
      ['h-[18px] w-[18px]', 'width: 1.125rem;'],
      ['rounded-[5px]', 'border-radius: calc(var(--radius) - 5px);'],
      ['border-[1.5px] border-foreground/30', 'border: 1.5px solid hsl(var(--foreground) / 0.3);'],
      ['bg-foreground/5', 'background-color: hsl(var(--foreground) / 0.05);'],
      ['hover:border-foreground/50', 'border-color: hsl(var(--foreground) / 0.5);'],
      [
        'shadow-[0_0_10px_-2px_hsl(var(--primary)/0.7)]',
        'box-shadow: 0 0 10px -2px hsl(var(--primary) / 0.7);',
      ],
      ['text-primary-foreground', 'background-color: hsl(var(--primary-foreground));'],
      ['M3.2 7.3 5.8 9.9 10.8 4.4', "d='M3.2 7.3 5.8 9.9 10.8 4.4'"],
      ['strokeWidth="1.75"', "stroke-width='1.75'"],
      ['disabled:opacity-40', 'opacity: 0.4;'],
    ]) {
      expect(app).toContain(inApp);
      expect(layer).toContain(onSite);
    }
  });
});
