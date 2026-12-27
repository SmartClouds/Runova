import { expect, type Page, test } from '@playwright/test';
import { FIXTURE_NEWS } from '../tests/fixtures/news/items';

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const panel = (page: Page, id: string) => page.locator(`#mega-${id}`);

const newestNews = [...FIXTURE_NEWS]
  .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  .slice(0, 3);

test.describe('header menu', () => {
  test('shows the three newest news items when News is hovered', async ({ page }) => {
    await page.goto('/features');
    await main(page).getByRole('link', { name: 'News' }).hover();
    const news = panel(page, 'news');
    await expect(news).toBeVisible();
    await expect(main(page).getByRole('link', { name: 'News', exact: true })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const links = news.locator('.mp-body a');
    await expect(links).toHaveCount(3);
    expect(await links.evaluateAll((all) => all.map((link) => link.getAttribute('href')))).toEqual(
      newestNews.map((item) => `/news/${item.slug}`),
    );
    await expect(links.first()).toContainText('Latest');
  });

  test('moves the open panel to the label the pointer moves to, then closes off the menu', async ({
    page,
  }) => {
    await page.goto('/features');
    await main(page).getByRole('link', { name: 'News' }).hover();
    await expect(panel(page, 'news')).toBeVisible();
    await main(page).getByRole('link', { name: 'Blog' }).hover();
    await expect(panel(page, 'blog')).toBeVisible();
    await expect(panel(page, 'news')).toBeHidden();
    await page.mouse.move(10, 600);
    await expect(panel(page, 'blog')).toBeHidden();
  });

  test('opens from the keyboard and closes with Escape back on the label', async ({ page }) => {
    await page.goto('/features');
    const resources = main(page).getByRole('button', { name: 'Resources' });
    await resources.focus();
    await page.keyboard.press('ArrowDown');
    await expect(panel(page, 'resources')).toBeVisible();
    await expect(panel(page, 'resources').getByRole('link', { name: /Download/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page, 'resources')).toBeHidden();
    await expect(resources).toBeFocused();
  });

  test('names the GitHub button with the site’s own chip, which Escape puts away', async ({
    page,
  }) => {
    await page.goto('/features');
    const link = page.getByRole('banner').getByRole('link', { name: 'Runova on GitHub' });
    const box = page.locator('[data-tooltip="Runova on GitHub"]');
    const chip = () =>
      box.evaluate((host) => {
        const style = getComputedStyle(host, '::after');
        const right = host.getBoundingClientRect().right;
        return {
          visibility: style.visibility,
          overflow: right - document.documentElement.clientWidth,
        };
      });
    await expect(link).not.toHaveAttribute('title');
    expect((await chip()).visibility).toBe('hidden');

    await link.hover();
    await expect.poll(async () => (await chip()).visibility).toBe('visible');
    expect((await chip()).overflow).toBeLessThanOrEqual(0);

    await page.keyboard.press('Escape');
    await expect.poll(async () => (await chip()).visibility).toBe('hidden');
  });

  test('still goes to the section page when a label is clicked', async ({ page }) => {
    await page.goto('/');
    await main(page).getByRole('link', { name: 'News' }).click();
    await expect(page).toHaveURL(/\/news$/);
  });

  test('opens the systems from the Download button, sliding over from the menu', async ({
    page,
  }) => {
    await page.goto('/features');
    await main(page).getByRole('link', { name: 'Help', exact: true }).hover();
    const download = page.locator('header [data-beam-source]');
    await download.hover();
    const systems = panel(page, 'download');
    await expect(systems).toBeVisible();
    await expect(download).toHaveAttribute('aria-expanded', 'true');
    await expect(systems.locator('.mp-grid a')).toHaveText([
      /Windows/,
      /macOS, Apple silicon/,
      /macOS, Intel/,
      /Linux/,
    ]);
    // The panel stays inside the window, though the button is near its right edge.
    const box = await systems.boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width - 16 + 0.5);
    await main(page).getByRole('button', { name: 'Resources' }).hover();
    await expect(panel(page, 'resources')).toBeVisible();
    await expect(systems).toBeHidden();
  });

  test('still goes to /download when the Download button is clicked', async ({ page }) => {
    await page.goto('/features');
    await page.locator('header [data-beam-source]').click();
    await expect(page).toHaveURL(/\/download$/);
  });

  test('shimmers the placeholders only while their panel is open', async ({ page }) => {
    // The shimmer moves a background, so it runs on the main thread every frame. The placeholders
    // sit in the closed panels until the menu is first opened, which on most visits is never.
    const shimmering = (scope: string) =>
      page.evaluate(
        (selector) =>
          document
            .getAnimations()
            .filter(
              (animation) =>
                animation.playState === 'running' &&
                ((animation.effect as KeyframeEffect).target as Element | null)?.matches(selector),
            ).length,
        `${scope} .mp-skeleton`,
      );
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/nav/latest.json', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/features');
    expect(await shimmering('header')).toBe(0);

    await main(page).getByRole('link', { name: 'News' }).hover();
    await expect(panel(page, 'news')).toBeVisible();
    await expect.poll(() => shimmering('#mega-news')).toBeGreaterThan(0);
    expect(await shimmering('#mega-blog')).toBe(0);
    release();
  });

  test('resizes the surface to the panel when the newest entries arrive after it opened', async ({
    page,
  }) => {
    // The placeholders hold the height of three entries, so six make the panel grow.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entries = Array.from({ length: 6 }, (_, index) => ({
      href: `/news/item-${index}`,
      title: `News item ${index}`,
      summary: 'A summary long enough to take its own line under the title.',
      meta: 'Dec 2026',
      tone: 'blue',
      image: null,
    }));
    await page.route('**/nav/latest.json', async (route) => {
      await held;
      await route.fulfill({ json: { news: entries, blog: null } });
    });
    await page.goto('/features');
    await main(page).getByRole('link', { name: 'News' }).hover();
    const news = panel(page, 'news');
    await expect(news).toBeVisible();
    const sizes = () =>
      news.evaluate((node) => ({
        panel: `${(node as HTMLElement).offsetHeight}px`,
        surface: document
          .querySelector<HTMLElement>('[data-mega-surface]')
          ?.style.getPropertyValue('--sh'),
      }));
    const before = await sizes();
    expect(before.surface).toBe(before.panel);

    release();
    await expect(news.locator('.mp-body a')).toHaveCount(6);
    await expect.poll(async () => (await sizes()).panel).not.toBe(before.panel);
    await expect
      .poll(async () => {
        const { panel, surface } = await sizes();
        return surface === panel;
      })
      .toBe(true);
  });

  test('watches no panel for size changes until one opens', async ({ page }) => {
    // A ResizeObserver delivers a first callback in the next rendering update. Watching the closed
    // panels from the start put that callback inside the page's first layout, and Lighthouse
    // counted the whole layout against this script as blocking time.
    await page.addInitScript(() => {
      const panels = new Set<Element>();
      (window as unknown as { watchedPanels: Set<Element> }).watchedPanels = panels;
      const observe = ResizeObserver.prototype.observe;
      const unobserve = ResizeObserver.prototype.unobserve;
      ResizeObserver.prototype.observe = function (target, options) {
        if (target.classList.contains('mega-panel')) panels.add(target);
        return observe.call(this, target, options);
      };
      ResizeObserver.prototype.unobserve = function (target) {
        panels.delete(target);
        return unobserve.call(this, target);
      };
    });
    const watched = () =>
      page.evaluate(() =>
        [...(window as unknown as { watchedPanels: Set<Element> }).watchedPanels].map(
          (node) => node.id,
        ),
      );
    await page.goto('/features');
    await page.waitForLoadState('load');
    expect(await watched()).toEqual([]);

    await main(page).getByRole('link', { name: 'News' }).hover();
    await expect(panel(page, 'news')).toBeVisible();
    expect(await watched()).toEqual(['mega-news']);

    await main(page).getByRole('link', { name: 'Blog' }).hover();
    await expect(panel(page, 'blog')).toBeVisible();
    expect(await watched()).toEqual(['mega-blog']);

    await page.mouse.move(10, 600);
    await expect(panel(page, 'blog')).toBeHidden();
    expect(await watched()).toEqual([]);
  });

  // The closed menus are half of the elements on a page, and most visits never open them. Laying
  // them out with the page made its first long task longer, which a slow phone feels.
  const laidOut = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll('.mega-panel, .sheet')]
        .filter((menu) =>
          [...menu.querySelectorAll('.mp-footer')].some((inner) => inner.checkVisibility()),
        )
        .map((menu) => menu.id),
    );

  test('lays out a panel the first time it opens, not with the page', async ({ page }) => {
    await page.goto('/features');
    expect(await laidOut(page)).toEqual([]);

    await main(page).getByRole('link', { name: 'News' }).hover();
    await expect(panel(page, 'news')).toBeVisible();
    expect(await laidOut(page)).toEqual(['mega-news']);
    const sizes = await panel(page, 'news').evaluate((node) => ({
      panel: `${(node as HTMLElement).offsetHeight}px`,
      surface: document
        .querySelector<HTMLElement>('[data-mega-surface]')
        ?.style.getPropertyValue('--sh'),
    }));
    expect(Number.parseInt(sizes.panel, 10)).toBeGreaterThan(100);
    expect(sizes.surface).toBe(sizes.panel);

    await page.mouse.move(10, 600);
    await expect(panel(page, 'news')).toBeHidden();
    await main(page).getByRole('link', { name: 'News' }).hover();
    await expect(panel(page, 'news').locator('.mp-body')).toBeVisible();
  });

  test('lays out the phone sheet the first time it opens, and still drops it in', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/features');
    expect(await laidOut(page)).toEqual([]);

    // Read in the same task as the click: a sheet that was never styled closed has nothing to
    // move from, and its sections would just appear.
    const moving = await page.getByRole('button', { name: 'Open menu' }).evaluate((button) => {
      (button as HTMLElement).click();
      const sections = [...document.querySelectorAll('.sheet-section')];
      const running = document
        .getAnimations()
        .map((animation) => (animation.effect as KeyframeEffect).target);
      return {
        sections: sections.length,
        moving: sections.filter((s) => running.includes(s)).length,
      };
    });
    expect(moving.sections).toBeGreaterThan(0);
    expect(moving.moving).toBe(moving.sections);
    expect(await laidOut(page)).toEqual(['site-sheet']);
  });

  test('moves into a sheet on a phone, which opens, fills and closes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/features');
    await expect(main(page)).toBeHidden();
    const button = page.getByRole('button', { name: 'Open menu' });
    await button.click();
    const sheet = page.getByRole('navigation', { name: 'Site menu' });
    await expect(sheet).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(sheet.locator('[data-latest="news"] a')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(button).toBeFocused();
  });
});
