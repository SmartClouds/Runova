import { loadRenderers } from 'astro:container';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getContainerRenderer as reactRenderer } from '@astrojs/react/container-renderer';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';
import IslandLoading from '../src/components/IslandLoading.astro';
import AccountOverviewPage from '../src/pages/account/index.astro';
import SignInPage from '../src/pages/account/sign-in.astro';

const pagesDir = join(__dirname, '../src/pages');

function astroFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return astroFiles(path);
    return entry.name.endsWith('.astro') ? [path] : [];
  });
}

/** Every `client:only` element in a page, from its opening tag to its closing tag. */
function clientOnlyIslands(source: string): { tag: string; element: string }[] {
  const islands: { tag: string; element: string }[] = [];
  for (const match of source.matchAll(/<([A-Z][\w.]*)\b[^>]*?\bclient:only\b[^>]*?(\/?)>/g)) {
    const [opening, tag, selfClosing] = match;
    const start = match.index ?? 0;
    if (selfClosing) {
      islands.push({ tag, element: opening });
      continue;
    }
    const close = source.indexOf(`</${tag}>`, start);
    islands.push({ tag, element: source.slice(start, close === -1 ? undefined : close) });
  }
  return islands;
}

describe('page islands that only render in the browser', () => {
  const pages = astroFiles(pagesDir)
    .map((path) => ({ page: relative(pagesDir, path), source: readFileSync(path, 'utf8') }))
    .filter(({ source }) => source.includes('client:only'));

  it('are found, so the check below has pages to look at', () => {
    expect(pages.length).toBeGreaterThan(20);
  });

  it.each(pages)('$page shows a loading state until its script runs', ({ source }) => {
    for (const { tag, element } of clientOnlyIslands(source)) {
      expect(element, `<${tag} client:only> has no loading fallback`).toMatch(
        /<IslandLoading\b[^>]*\bslot="fallback"/,
      );
    }
  });
});

describe('the loading state', () => {
  let container: AstroContainer;

  beforeAll(async () => {
    container = await AstroContainer.create({
      renderers: await loadRenderers([reactRenderer()]),
      astroConfig: { site: 'https://runovahq.com' },
    });
  });

  it('tells a screen reader the page is loading', async () => {
    const html = await container.renderToString(IslandLoading);
    expect(html).toMatch(/role="status"/);
    expect(html).toContain('Loading');
  });

  it('can name what is loading', async () => {
    const html = await container.renderToString(IslandLoading, {
      props: { label: 'Loading your account' },
    });
    expect(html).toContain('Loading your account');
  });

  it('fills the sign-in card before the form arrives', async () => {
    const response = await container.renderToResponse(SignInPage, {
      request: new Request('https://runovahq.com/account/sign-in'),
    });
    const html = await response.text();
    const main = html.match(/<main id="main"[\s\S]*?<\/main>/)?.[0] ?? '';
    expect(main).toMatch(/role="status"/);
    expect(main).toContain('Loading');
  });

  it('fills an account page before its content arrives', async () => {
    const response = await container.renderToResponse(AccountOverviewPage, {
      request: new Request('https://runovahq.com/account'),
      locals: { account: { id: 1, email: 'a@runovahq.com', displayName: 'Ada', staff: false } },
    });
    const html = await response.text();
    const main = html.match(/<main id="main"[\s\S]*?<\/main>/)?.[0] ?? '';
    expect(main).toMatch(/role="status"/);
  });
});
