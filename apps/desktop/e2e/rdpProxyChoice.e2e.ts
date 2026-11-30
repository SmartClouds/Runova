import { createServer } from 'node:net';
import { expect, type Page, test } from '@playwright/test';
import { type FakeRdpServer, startFakeRdpServer } from '../src/main/rdp/testing/fakeRdpServer';
import { rdpStyleCertificate } from '../src/main/rdp/testing/rdpCertificate';
import { type LaunchedApp, launchApp } from './app';

/**
 * Each Remote Desktop server chooses how it uses the proxy from the Network settings: follow
 * them, connect directly, or always go through the proxy. The connections here are real ones
 * from the main process (the same route a session takes), against a small server that answers
 * like Windows does and a proxy port nobody listens on.
 */

const OPTIONS = {
  resolution: 'fitWindow',
  fullscreenOnConnect: false,
  maximizeOnConnect: false,
  clipboard: true,
  fileTransfer: true,
  nla: true,
};

interface CertificateCheck {
  ok: boolean;
  failure?: { code: string; message: string };
}

let launched: LaunchedApp | undefined;
let rdpServer: FakeRdpServer | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await rdpServer?.close();
  rdpServer = undefined;
});

/** A loopback port that refuses connections, so a proxy there can never be reached. */
async function deadPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function rdp<T>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return (await page.evaluate(
    ([name, params]) =>
      (
        window as unknown as {
          runova: { rdp: Record<string, (...input: unknown[]) => Promise<unknown>> };
        }
      ).runova.rdp[name as string](...(params as unknown[])),
    [method, args] as const,
  )) as T;
}

/** Saves a server with the given proxy choice and reads its certificate the way a session connects. */
async function checkWith(page: Page, port: number, proxy: string): Promise<CertificateCheck> {
  const saved = await rdp<{ id: string }>(page, 'saveServer', {
    nickname: `Box (${proxy})`,
    host: '127.0.0.1',
    port,
    username: 'Administrator',
    options: { ...OPTIONS, proxy },
  });
  return rdp<CertificateCheck>(page, 'checkCertificate', saved.id);
}

async function openRemoteDesktop(page: Page): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/remote';
  });
  await page.getByRole('button', { name: 'Remote Desktop', exact: true }).click();
}

test('connects each server the way its proxy choice says, bypass list or not', async () => {
  rdpServer = await startFakeRdpServer(rdpStyleCertificate('windows'));
  launched = await launchApp({
    settings: {
      proxy: {
        mode: 'manual',
        protocol: 'http',
        host: '127.0.0.1',
        port: await deadPort(),
        username: '',
        password: '',
        // The server's address skips the proxy, unless the server always wants one.
        bypassList: ['127.0.0.1'],
      },
    },
  });
  const { page } = launched;

  expect((await checkWith(page, rdpServer.port, 'app')).ok).toBe(true);
  expect((await checkWith(page, rdpServer.port, 'direct')).ok).toBe(true);
  const always = await checkWith(page, rdpServer.port, 'always');
  expect(always.ok).toBe(false);
  expect(always.failure?.code).toBe('proxy-failed');
});

test('refuses to connect a proxy-only server directly when no proxy is on', async () => {
  rdpServer = await startFakeRdpServer(rdpStyleCertificate('windows'));
  launched = await launchApp({});

  const result = await checkWith(launched.page, rdpServer.port, 'always');

  expect(result.ok).toBe(false);
  expect(result.failure?.code).toBe('proxy-required');
  expect(rdpServer.connections()).toBe(0);
});

test('picks a proxy choice in the server dialog and marks the server in the list', async () => {
  launched = await launchApp({});
  const { page } = launched;
  await openRemoteDesktop(page);

  await page.getByRole('button', { name: 'Add server' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add Remote Desktop server' });
  await dialog.getByLabel('Nickname').fill('Office PC');
  await dialog.getByLabel('Computer').fill('192.168.1.20');
  await dialog.getByLabel('Username').fill('Administrator');

  await dialog.getByRole('button', { name: /^Proxy/ }).click();
  await expect(dialog.getByRole('radio', { name: 'Follow Network settings' })).toBeChecked();

  // No proxy is on, so a proxy-only server warns before it is saved.
  await dialog.getByRole('radio', { name: 'Always use the proxy' }).click();
  await expect(dialog.getByRole('alert')).toContainText("won't connect until you turn a proxy on");

  await dialog.getByRole('radio', { name: 'Connect directly' }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add server', exact: true }).click();

  await expect(page.getByText('Office PC')).toBeVisible();
  await expect(page.getByText('No proxy', { exact: true })).toBeVisible();
  const list = await rdp<{ options: { proxy: string } }[]>(page, 'listServers');
  expect(list.map((server) => server.options.proxy)).toEqual(['direct']);
});
