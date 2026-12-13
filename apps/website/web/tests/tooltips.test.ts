import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The site has no native browser tooltips: a hint is drawn like the app's, by SimpleTooltip
 * (components/ui/tooltip.tsx) in an island and by `data-tooltip` in Astro markup. This scans the
 * site's source so a `title` attribute cannot creep back in.
 */

const src = fileURLToPath(new URL('../src', import.meta.url));
/** The boards, which the desktop app draws with the same files (E143). */
const boards = fileURLToPath(new URL('../../../desktop/src/shared/boards/ui', import.meta.url));
const CODE = /\.(astro|tsx|mdx?)$/;

/** Our own components that hand their attributes on to a DOM element. */
const FORWARDING = new Set([
  'AlertDialogAction',
  'AlertDialogCancel',
  'AlertDialogContent',
  'AlertDialogTrigger',
  'AppCheckbox',
  'AppInput',
  'AppRadio',
  'Button',
  'Checkbox',
  'Input',
  'Label',
  'NativeSelect',
  'PasswordInput',
  'Textarea',
]);

/** A `<link title>` names a feed and an `<iframe title>` names a frame; neither is a hint. */
const NAMING = new Set(['link', 'iframe']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return CODE.test(name) ? [path] : [];
  });
}

/** The attribute names of a tag whose `<name` ends at `from`, leaving out their values. */
function attributes(text: string, from: number): string {
  let names = '';
  let depth = 0;
  let quote = '';
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      // `{title}` alone is Astro's shorthand for `title={title}`.
      if (depth === 0 && /\s/.test(text[i - 1]) && text.startsWith('{title}', i))
        names += ' title ';
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (depth === 0) {
      if (char === '>') break;
      names += char;
    }
  }
  return names;
}

function nativeTitles(text: string): number[] {
  const lines: number[] = [];
  for (const match of text.matchAll(/<([A-Za-z][\w.-]*)(?=[\s/>])/g)) {
    const tag = match[1];
    const native = /^[a-z]/.test(tag) ? !NAMING.has(tag) : FORWARDING.has(tag);
    if (
      native &&
      /(?<![\w.:-])title(?![\w-])/.test(attributes(text, match.index + match[0].length))
    )
      lines.push(text.slice(0, match.index).split('\n').length);
  }
  return lines;
}

describe('tooltips', () => {
  it('no element is given the browser’s own title tooltip', () => {
    const found = [...files(src), ...files(boards)].flatMap((file) =>
      nativeTitles(readFileSync(file, 'utf8')).map((line) => `${relative(src, file)}:${line}`),
    );
    expect(found).toEqual([]);
  });

  it('no script sets one either', () => {
    const found = [...files(src), ...files(boards)]
      .concat(join(src, 'components/header/latest.ts'), join(src, 'components/header/menu.ts'))
      .filter((file) =>
        /(?<!document)\.title\s*=[^=]|setAttribute\(\s*['"]title['"]/.test(
          readFileSync(file, 'utf8'),
        ),
      );
    expect(found).toEqual([]);
  });

  it('the scan catches what it is meant to catch', () => {
    for (const bad of [
      '<a href="/x" title="Help">x</a>',
      '<li\n  key={a.id}\n  title={a.label}\n/>',
      '<time dateTime={at} title={format(at)}>x</time>',
      '<Button onClick={() => go()} title="Sign out">x</Button>',
      '<abbr {title}>x</abbr>',
    ]) {
      expect(nativeTitles(bad), bad).not.toEqual([]);
    }
    for (const good of [
      '<Notice title="Not saved">x</Notice>',
      '<link rel="alternate" title="Runova blog" href="/rss.xml" />',
      '<h2>{title}</h2>',
      '<div aria-label="title" data-title={title}>x</div>',
      '<a href={a > b ? title : other}>x</a>',
    ]) {
      expect(nativeTitles(good), good).toEqual([]);
    }
  });

  it('the site draws the chip with the app’s tooltip values', () => {
    const app = readFileSync(
      fileURLToPath(
        new URL('../../../desktop/src/renderer/src/components/ui/tooltip.tsx', import.meta.url),
      ),
      'utf8',
    );
    const css = readFileSync(join(src, 'styles/global.css'), 'utf8');
    const chip = /\.app-tooltip,\s*\[data-tooltip\]::after \{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const [inApp, onSite] of [
      ['max-w-[min(22rem,calc(100vw-2rem))]', 'max-width: min(22rem, calc(100vw - 2rem));'],
      ['px-2.5 py-1.5', 'padding: 0.375rem 0.625rem;'],
      ['bg-popover/80', 'background-color: hsl(var(--popover) / 0.8);'],
      ['text-xs font-medium leading-relaxed', 'font-size: 0.75rem;'],
      ['shadow-[0_8px_24px_-6px_hsl(0_0%_0%/0.35)]', '0 8px 24px -6px hsl(0 0% 0% / 0.35);'],
      ['backdrop-blur-xl', 'backdrop-filter: blur(24px);'],
    ]) {
      expect(app).toContain(inApp);
      expect(chip).toContain(onSite);
    }
  });
});
