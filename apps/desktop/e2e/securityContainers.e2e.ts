import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { createProject, type LaunchedApp, launchApp } from './app';
import { type DevHost, dotnetAvailable, startDevHost } from './devHost';

/**
 * The checklist's container items (T040) against the DevHost. An app deployed with a port on every
 * address shows under "Container ports kept private" with its app and the risk. The fix previews
 * the exact binding change and override file, asks before cutting off people who open the port
 * directly, and deploys the app again with the port on 127.0.0.1. Grafana, which Runova did not
 * start, gets the compose lines instead, and the pretend "ops" agent holding the Docker socket is
 * ignored with a reason and fades.
 */

test.skip(!dotnetAvailable(), 'needs the .NET SDK to build the server core DevHost');

const DEV_PASSWORD = 'runova-local-password';

let devHost: DevHost | undefined;
let launched: LaunchedApp | undefined;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  devHost = await startDevHost();
});

test.afterAll(() => {
  devHost?.stop();
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function signIn(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Deploy' }).click();
  await expect(page.getByText('Sign in to manage this core.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in to DevHost' });
  await dialog.getByLabel('Password', { exact: true }).fill(DEV_PASSWORD);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/Signed in as/)).toBeVisible();
}

const section = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Server sections' }).getByRole('button', { name });

/** An app left public on purpose, through the same calls the New App wizard makes. */
async function deployPublicApp(page: Page, projectId: string): Promise<void> {
  await page.evaluate(async (project) => {
    const api = (
      window as unknown as {
        runova: {
          deploy: { listServers(): Promise<Array<{ id: string }>> };
          deployStacks: {
            preview(input: unknown): Promise<{ requiresAcknowledgment: string[] }>;
            create(
              input: unknown,
            ): Promise<{ stack: { id: string }; revision: { number: number } }>;
            deploy(input: unknown): Promise<unknown>;
          };
        };
      }
    ).runova;
    const [server] = await api.deploy.listServers();
    const source = { projectId: project, composePath: 'compose.yaml', environmentId: null };
    const preview = await api.deployStacks.preview({ ...source, proxiedServices: [] });
    const created = await api.deployStacks.create({
      ...source,
      serverId: server.id,
      name: 'e2e-open',
      proxiedServices: [],
      acknowledgedRisks: preview.requiresAcknowledgment,
    });
    await api.deployStacks.deploy({
      serverId: server.id,
      stackId: created.stack.id,
      revision: created.revision.number,
    });
  }, projectId);
}

test('binds an app published on 0.0.0.0 to 127.0.0.1 from the checklist', async () => {
  test.setTimeout(240_000);
  if (!devHost) throw new Error('DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page, projectDir } = launched;
  writeFileSync(
    join(projectDir, 'compose.yaml'),
    `services:
  web:
    image: nginx:1.29
    restart: unless-stopped
    ports:
      - "18080:80"
    healthcheck:
      test: ["CMD", "true"]
`,
  );
  const projectId = await createProject(launched);
  await signIn(page);
  await deployPublicApp(page, projectId);

  await section(page, 'Security').click();
  const list = page.getByRole('list', { name: 'Checklist' });
  const item = list.getByRole('listitem', { name: /^Container ports kept private: / });
  const web = item.getByRole('listitem', { name: /^e2e-open-web-1: / });
  // The deploy finishes on its own; the checklist is read again until the app shows.
  await expect(async () => {
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(item).toHaveAccessibleName(/Needs fixing/, { timeout: 5_000 });
    const toggle = item.getByRole('button', { name: /^Show \d+ containers?$/ });
    if (await toggle.isVisible()) await toggle.click();
    await expect(web).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000 });

  await expect(web.getByText('App e2e-open')).toBeVisible();
  await expect(web.getByText(/18080\/tcp on every address/)).toBeVisible();

  // Grafana was not started by Runova: the lines to change, no bind button.
  const grafana = item.getByRole('listitem', { name: /^monitoring-grafana-1: / });
  await expect(grafana.getByText('Not from Runova')).toBeVisible();
  await expect(grafana.getByRole('button', { name: 'Bind to 127.0.0.1' })).toHaveCount(0);
  await grafana.getByRole('button', { name: 'How to fix' }).click();
  await expect(grafana.getByLabel('How to fix monitoring-grafana-1')).toContainText(
    '127.0.0.1:3001:3000',
  );

  await web.getByRole('button', { name: 'Bind to 127.0.0.1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bind web to 127.0.0.1?' });
  const changes = dialog.getByRole('list', { name: 'Port changes' });
  await expect(changes).toContainText('0.0.0.0:18080', { timeout: 30_000 });
  await expect(changes).toContainText('127.0.0.1:18080');
  await expect(dialog.getByLabel('Override file')).toContainText('host_ip: 127.0.0.1');
  const apply = dialog.getByRole('button', { name: 'Bind and deploy' });
  await expect(apply).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /may lose it/ }).click();
  await apply.click();

  await expect(dialog).toBeHidden();
  // Under the item: the row itself goes once the checklist sees the port private.
  await expect(item.getByText(/Private now: revision 2 of e2e-open is live/)).toBeVisible({
    timeout: 90_000,
  });
  // Live, so the checklist looked again: the app's container no longer shows.
  await expect(item.getByRole('listitem', { name: /^e2e-open-web-1: / })).toHaveCount(0, {
    timeout: 30_000,
  });
});

test('ignores a container with a reason and shows it faded', async () => {
  test.setTimeout(180_000);
  if (!devHost) throw new Error('DevHost did not start');
  launched = await launchApp({
    settings: {},
    env: { RUNOVA_DEPLOY_DEV_CORE: String(devHost.port) },
  });
  const { page } = launched;
  await signIn(page);
  await section(page, 'Security').click();

  const list = page.getByRole('list', { name: 'Checklist' });
  const item = list.getByRole('listitem', {
    name: 'No container holds the Docker socket: Needs fixing',
  });
  await expect(item).toBeVisible({ timeout: 30_000 });
  await item.getByRole('button', { name: 'Show 1 container' }).click();
  const agent = item.getByRole('listitem', { name: 'ops-agent-1: Needs fixing' });
  await expect(agent.getByText(/Docker socket/).first()).toBeVisible();

  await agent.getByRole('button', { name: 'Ignore ops-agent-1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ignore ops-agent-1?' });
  await dialog.getByRole('button', { name: 'Ignore' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Say why');
  await dialog.getByLabel('Why is it fine?').fill('Portainer manages the other apps.');
  await dialog.getByRole('button', { name: 'Ignore' }).click();
  await expect(dialog).toBeHidden();

  const faded = list.getByRole('listitem', {
    name: 'No container holds the Docker socket: Ignored',
  });
  await expect(faded).toBeVisible({ timeout: 30_000 });
  // Still open, and the row says why it is ignored.
  await expect(faded.getByRole('button', { name: 'Hide 1 container' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(faded.getByText('Portainer manages the other apps.')).toBeVisible();
  await faded.getByRole('button', { name: 'Stop ignoring ops-agent-1' }).click();
  await expect(item).toBeVisible({ timeout: 30_000 });
});
