import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { initGitRepo, type LaunchedApp, launchApp, openWorkspace } from './app';

/**
 * Every item of the editor's right-click menu starts with an icon. The icons are matched to
 * Monaco's own labels, so this runs against the real menu: a Monaco upgrade that renames or adds
 * an item fails here instead of leaving a blank row.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

const rows = (page: Page): Locator =>
  page.locator('.context-view.monaco-menu-container .action-label:not(.separator)');

/** Each row's label, and whether an icon is drawn in front of it. */
async function menuRows(page: Page): Promise<{ label: string; icon: boolean }[]> {
  await expect(rows(page).first()).toBeVisible();
  return rows(page).evaluateAll((elements) =>
    elements.map((element) => {
      const before = getComputedStyle(element, '::before');
      return {
        label: element.getAttribute('aria-label') ?? '',
        icon: before.maskImage.startsWith('url("data:image/svg+xml') && before.width === '14px',
      };
    }),
  );
}

test('the right-click menu has an icon on every item, in a diff and in a file', async () => {
  const testInfo = test.info();
  launched = await launchApp({ settings: {} });
  const { page, projectDir } = launched;
  const file = join(projectDir, 'greet.ts');
  initGitRepo(launched);
  writeFileSync(file, 'export function greet(name: string) {\n  return name;\n}\n');
  execSync('git add greet.ts', { cwd: projectDir });
  execSync('git -c user.name=e2e -c user.email=e2e@example.com commit -q -m "feat: greet"', {
    cwd: projectDir,
  });
  writeFileSync(file, 'export function greet(name: string) {\n  return `hi ${name}`;\n}\n');
  await openWorkspace(launched);

  // The diff of an unstaged change, with its own line actions on top.
  await page.getByText('greet.ts', { exact: true }).first().click();
  const changed = page.locator('.monaco-diff-editor .editor.modified .view-line', {
    hasText: 'hi',
  });
  await expect(changed).toBeVisible({ timeout: 30_000 });
  await changed.click({ button: 'right' });
  const inDiff = await menuRows(page);
  expect(inDiff.map((row) => row.label)).toEqual(
    expect.arrayContaining([
      'Discard Selected Lines',
      'Stage Selected Lines',
      'Change All Occurrences',
      'Cut',
      'Copy',
      'Paste',
      'Command Palette',
    ]),
  );
  expect(inDiff.filter((row) => !row.icon)).toEqual([]);
  await testInfo.attach('diff menu', {
    body: await page.locator('.context-view.monaco-menu-container').screenshot(),
    contentType: 'image/png',
  });
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(0);

  // The same file in the editor, where the TypeScript support adds its own items.
  const input = page.getByRole('combobox', { name: /search files, types, members and text/i });
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+P');
    await expect(input).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await input.fill('greet.ts');
  await expect(page.getByRole('option').filter({ hasText: 'greet.ts' }).first()).toBeVisible();
  await page.keyboard.press('Enter');
  const line = page.locator('.monaco-editor:not(.original, .modified) .view-line', {
    hasText: 'export function',
  });
  await expect(line.first()).toBeVisible({ timeout: 30_000 });
  // The language service registers once its worker is up, so the menu is reopened until it has.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await line.first().getByText('greet').click({ button: 'right' });
    await expect(rows(page).and(page.locator('[aria-label="Go to Definition"]'))).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  const inFile = await menuRows(page);
  expect(inFile.filter((row) => !row.icon)).toEqual([]);
  await testInfo.attach('file menu', {
    body: await page.locator('.context-view.monaco-menu-container').screenshot(),
    contentType: 'image/png',
  });

  // The Peek submenu is drawn the same way.
  await rows(page).and(page.locator('[aria-label="Peek"]')).hover();
  await expect(rows(page).and(page.locator('[aria-label="Peek References"]'))).toBeVisible();
  expect((await menuRows(page)).filter((row) => !row.icon)).toEqual([]);
});
