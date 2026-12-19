import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type LaunchedApp, launchApp } from './app';

/**
 * Moving between projects without leaving the project page: the column of projects on its left
 * opens another project on the section that is already open, so Git stays Git, and Back returns
 * to the project before. The header's switcher does the same for narrow windows, and the Projects
 * list can open a project right on a section.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function createProjects(current: LaunchedApp, names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    const folder = join(current.root, name.toLowerCase());
    mkdirSync(folder, { recursive: true });
    const created = await current.page.evaluate(
      ({ folderPath, projectName }) =>
        window.runova.projects.create({
          name: projectName,
          folderPath,
          description: '',
          tags: [],
          agentType: 'claude',
          notes: '',
          runCommands: [],
        }),
      { folderPath: folder, projectName: name },
    );
    ids.push((created as { id: string }).id);
  }
  return ids;
}

const hash = (current: LaunchedApp): Promise<string> =>
  current.page.evaluate(() => window.location.hash);

test('switch project from the column, the header and the Projects list, keeping the section', async () => {
  launched = await launchApp({ settings: {} });
  const current = launched;
  const { page } = current;
  await page.setViewportSize({ width: 1440, height: 900 });
  const [apolloId, boreasId] = await createProjects(current, ['Apollo', 'Boreas']);

  // A project made through IPC is not in the cached list yet, so reload onto its Git section.
  await page.evaluate((id) => {
    window.location.hash = `#/projects/${id}?tab=git`;
  }, apolloId);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Apollo' })).toBeVisible();

  const column = page.getByRole('navigation', { name: 'Switch project' });
  await expect(column).toBeVisible();
  await expect(column.getByRole('button', { name: 'Apollo' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // One click on Boreas lands on Boreas's Git section.
  await column.getByRole('button', { name: 'Boreas' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Boreas' })).toBeVisible();
  await expect.poll(() => hash(current)).toBe(`#/projects/${boreasId}?tab=git`);
  const sections = page.getByRole('navigation', { name: 'Project sections' });
  await expect(sections.getByRole('button', { name: /^Git/ })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // Back returns to Apollo, still on Git.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Apollo' })).toBeVisible();
  await expect.poll(() => hash(current)).toBe(`#/projects/${apolloId}?tab=git`);

  // The keyboard steps through the list too. The newest project comes first, so Boreas sits
  // above Apollo.
  await page.keyboard.press('Control+Alt+ArrowUp');
  await expect(page.getByRole('heading', { level: 1, name: 'Boreas' })).toBeVisible();
  await expect.poll(() => hash(current)).toBe(`#/projects/${boreasId}?tab=git`);

  // The header's switcher, for windows too narrow for the column.
  await page.getByRole('button', { name: 'Switch project' }).click();
  await page.getByRole('option', { name: /Apollo/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Apollo' })).toBeVisible();
  await expect.poll(() => hash(current)).toBe(`#/projects/${apolloId}?tab=git`);

  // All projects goes back to the list, where a card opens a project right on a section.
  await column.getByRole('button', { name: 'All projects' }).click();
  await expect.poll(() => hash(current)).toBe('#/projects');
  const boreasCard = page.locator(`[data-project-id="${boreasId}"]`);
  await boreasCard.hover();
  await boreasCard.getByRole('button', { name: 'Jump to a section' }).click();
  await page.getByRole('menuitem', { name: 'Docker' }).click();
  await expect.poll(() => hash(current)).toBe(`#/projects/${boreasId}?tab=docker`);
  await expect(page.getByRole('heading', { level: 1, name: 'Boreas' })).toBeVisible();
});
