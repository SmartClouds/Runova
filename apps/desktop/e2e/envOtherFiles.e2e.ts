import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createProject, initGitRepo, type LaunchedApp, launchApp } from './app';

/**
 * A signing keystore kept in the Environments tab next to the env files: added through the file
 * dialog, kept encrypted across a restart, written back byte for byte, and deleted.
 */

// Every byte there is, so a keystore that went through text anywhere would come back different.
const KEYSTORE = Buffer.from([0xfe, 0xed, 0xfe, 0xed, ...Array.from({ length: 256 }, (_, i) => i)]);

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** Answers the next file dialogs the way a person would, since a test can't click native ones. */
async function answerDialogs(current: LaunchedApp, open: string, save: string): Promise<void> {
  await current.app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.open] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.save });
    },
    { open, save },
  );
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright wants its fixtures destructured
test('a keystore is kept with an environment and comes back byte for byte', async ({}) => {
  launched = await launchApp({ settings: {} });
  const { page, root, projectDir, userDataDir } = launched;
  initGitRepo(launched);
  const projectId = await createProject(launched);
  const source = join(root, 'upload.jks');
  const copy = join(projectDir, 'upload-copy.jks');
  writeFileSync(source, KEYSTORE);
  await answerDialogs(launched, source, copy);

  await page.evaluate(async (id) => {
    const api = (
      window as unknown as {
        runova: { environments: { save(input: unknown): Promise<unknown> } };
      }
    ).runova.environments;
    await api.save({ projectId: id, name: 'Production', kind: 'production' });
    location.hash = `#/projects/${id}?tab=environments`;
  }, projectId);
  await page.reload();

  const other = page.getByRole('region', { name: 'Other files' });
  await other.getByRole('button', { name: 'Add files' }).click();
  const row = other.getByRole('listitem').filter({ hasText: 'upload.jks' });
  await expect(row).toContainText('Keystore');
  await expect(row).toContainText('260 B');
  await expect(
    page.getByRole('region', { name: 'Env files' }).getByText('No env files saved yet.'),
  ).toBeVisible();

  // Only sealed contents reach the disk.
  const stored = readFileSync(join(userDataDir, 'data', 'project-environments.json'), 'utf-8');
  expect(stored).toContain('upload.jks');
  expect(stored).not.toContain(KEYSTORE.toString('base64'));

  await page.reload();
  await row.getByRole('button', { name: 'Save a copy' }).click();
  await expect(page.getByText('upload.jks is not in .gitignore', { exact: false })).toBeVisible();
  expect(readFileSync(copy).equals(KEYSTORE)).toBe(true);

  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'Add files' })).toBeVisible();
});
