import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

/** Started by the tests of the panel and by those of the desktop app, so it takes its folder. */
const PROGRAM = 'server/tests/Runova.Mail.Stand/bin/Debug/net11.0/Runova.Mail.Stand.dll';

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
  /** The folder of its project, for whoever has to build it first. */
  static readonly project = 'server/tests/Runova.Mail.Stand';

  private constructor(
    private readonly process: ChildProcess,
    readonly at: Ready,
  ) {}

  /** `mail` is the apps/mail folder. `args` are the program's own, such as `--web` and `--port`. */
  static async start(mail: string, args: string[] = []): Promise<Stand> {
    const child = spawn('dotnet', [join(mail, PROGRAM), ...args], {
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
  /** Lets in with a token that something else made. */
  acceptToken = (text: string) => this.control('PUT', '/cloudflare-token', { text });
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
