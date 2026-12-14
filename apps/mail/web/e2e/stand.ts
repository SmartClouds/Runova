import { type ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';

const from = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const PROGRAM = from(
  '../../server/tests/Runova.Mail.Stand/bin/Debug/net11.0/Runova.Mail.Stand.dll',
);

interface Ready {
  url: string;
  control: string;
  setupCode: string;
  password: string;
  cloudflareToken: string;
  resendKey: string;
}

/** A real mail server of its own, with stand-ins for everything that is not on this machine. */
export class Stand {
  private constructor(
    private readonly process: ChildProcess,
    readonly at: Ready,
  ) {}

  static async start(): Promise<Stand> {
    const child = spawn('dotnet', [PROGRAM, '--web', from('../dist')], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const said: string[] = [];
    child.stderr.on('data', (data) => said.push(String(data)));
    const ready = await new Promise<Ready>((resolve, reject) => {
      createInterface({ input: child.stdout }).on('line', (line) => {
        said.push(line);
        if (line.startsWith('{"url"')) resolve(JSON.parse(line) as Ready);
      });
      child.on('error', reject);
      child.on('exit', (code) =>
        reject(new Error(`The stand ended with ${code}:\n${said.join('\n')}`)),
      );
    });
    return new Stand(child, ready);
  }

  async stop(): Promise<void> {
    if (this.process.exitCode !== null) return;
    const gone = new Promise((resolve) => this.process.once('exit', resolve));
    this.process.stdin?.end();
    await gone;
  }

  private async control(method: string, path: string, body?: unknown): Promise<unknown> {
    const answer = await fetch(this.at.control + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text}`);
    return text.startsWith('[') || text.startsWith('{') ? JSON.parse(text) : text;
  }

  addZone = (name: string, status = 'active') => this.control('POST', '/zones', { name, status });
  addRecord = (zone: string, type: string, content: string, priority?: number) =>
    this.control('POST', `/zones/${zone}/records`, { type, content, priority });
  records = (zone: string) => this.control('GET', `/zones/${zone}`) as Promise<string[]>;
  addPerson = (email: string, role = 'user') => this.control('POST', '/people', { email, role });
  /** Through the entrance the Worker uses. Answers with the status it got. */
  deliver = (mail: { to: string; subject: string; from?: string; text?: string; raw?: string }) =>
    this.control('POST', '/mail', mail) as Promise<string>;
  sent = () => this.control('GET', '/sent') as Promise<{ provider: string; body: unknown }[]>;
  skip = (seconds: number) => this.control('POST', `/clock/${seconds}`);
}

/** Pages that break their security policy or throw fail their test, whatever it was about. */
async function watch(page: Page, problems: string[]): Promise<void> {
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text());
  });
}

export const test = base.extend<{ stand: Stand }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of what a fixture needs
  stand: async ({}, use) => {
    const stand = await Stand.start();
    await use(stand);
    await stand.stop();
  },
  page: async ({ page, stand }, use) => {
    const problems: string[] = [];
    await watch(page, problems);
    await page.goto(stand.at.url);
    await use(page);
    expect(problems).toEqual([]);
  },
});

/** Makes the first owner in the browser, and leaves the guide open. */
export async function setUp(page: Page, stand: Stand): Promise<void> {
  await page.getByLabel('Setup code').fill(stand.at.setupCode);
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Email address').fill('sam@example.com');
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Make my account' }).click();
  await expect(page.getByRole('heading', { name: 'Set up your mail server' })).toBeVisible();
}

export async function signIn(page: Page, stand: Stand, email: string): Promise<void> {
  await page.goto(stand.at.url);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(stand.at.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export { expect };
