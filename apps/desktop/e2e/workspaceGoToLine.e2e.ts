import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type LaunchedApp, launchApp, openWorkspace } from './app';

/**
 * Ctrl+G over a file asks for a line and puts the cursor there, instead of opening the prompt
 * builder the way it does elsewhere on the Workspace, or Monaco's own Go to line box.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** The workspace binds its keys in an effect, so an early press is retried until it lands. */
async function openSearch(page: Page): Promise<Locator> {
  const input = page.getByRole('combobox', { name: /search files, types, members and text/i });
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+P');
    await expect(input).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  return input;
}

test('Ctrl+G in a file goes to the line typed into the dialog', async () => {
  launched = await launchApp({ settings: {} });
  const { page, projectDir } = launched;
  const file = join(projectDir, 'lines.txt');
  writeFileSync(file, 'line1\nline2\nline3\nline4\nline5\n');
  await openWorkspace(launched);
  await expect(page.getByText('Pick a project to work on')).toBeHidden();

  const input = await openSearch(page);
  await input.fill('x:line3');
  await expect(page.getByRole('option').filter({ hasText: 'line3' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(input).toBeHidden();
  const lines = page.locator('.monaco-editor .view-lines').first();
  await expect(lines).toContainText('line5', { timeout: 30_000 });

  // With the cursor in the editor, the key is the app's, not Monaco's.
  await lines.click();
  await page.keyboard.press('ControlOrMeta+G');
  const dialog = page.getByRole('dialog', { name: 'Go to line' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('lines.txt has 6 lines.');
  await expect(page.locator('.quick-input-widget')).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Build Prompt' })).toBeHidden();

  await dialog.getByLabel('Line number').fill('4');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();

  // The cursor sits at the start of line 4 and the editor still has focus, so typing lands there.
  await page.keyboard.type('X');
  await expect(lines).toContainText('Xline4');
  // Ctrl+S saves the draft the tab has taken in, so it waits for the edit to register.
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+S');
  await expect.poll(() => readFileSync(file, 'utf8')).toBe('line1\nline2\nline3\nXline4\nline5\n');

  // From outside the editor, with the file still in the focused pane, it opens all the same.
  await page.getByText('lines.txt', { exact: true }).first().click();
  await page.keyboard.press('ControlOrMeta+G');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
