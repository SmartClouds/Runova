import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DISTRO_IMAGES,
  skipWhenNoServers,
  startTestServer,
  systemTestsEnabled,
  type TestServer,
  testServerImages,
} from './testing/testServers';

/**
 * Runova Mail's own installer (apps/mail/install) on clean servers: the one line, then an update, two
 * updates that fail, a backup, a restore and the removal. Docker is not on these servers before.
 * Needs RUNOVA_SYSTEM_TESTS=1 and Docker, and builds the mail image unless RUNOVA_MAIL_TEST_IMAGE
 * names one that is there.
 */

const enabled = systemTestsEnabled();
const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const IMAGE = process.env.RUNOVA_MAIL_TEST_IMAGE ?? 'runova-mail:system-test';
const PASSWORD = 'quiet-otter-plays-chess';
const images = testServerImages(DISTRO_IMAGES, ['ubuntu-24.04']);

function docker(args: string[], input?: string | Buffer, timeout = 600_000): string {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    input,
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

function fetchImage(image: string): void {
  try {
    docker(['image', 'inspect', image]);
  } catch {
    docker(['pull', '--quiet', image]);
  }
}

/**
 * Waits until the registry answers. Docker takes the published port at once, so a push right after
 * `docker run` can reach the port while nothing listens behind it yet and fail with an EOF.
 */
async function registryAnswers(port: number): Promise<void> {
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/v2/`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > until) throw new Error(`The registry on port ${port} never answered.`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** An image made from some lines, for the versions that do not work. */
function build(tag: string, dockerfile: string): void {
  docker(['build', '--quiet', '--tag', tag, '-'], dockerfile);
}

const BAD = 'runova-mail:does-not-start';
const CHANGED = 'runova-mail:changes-the-data';
let garage = '';
let installer = '';

/** A server with a registry of its own, which Docker on it trusts because it is on the same machine. */
class MailServer {
  private constructor(
    private readonly server: TestServer,
    private readonly registry: string,
    private readonly port: number,
  ) {}

  static async start(image: (typeof DISTRO_IMAGES)[number]): Promise<MailServer> {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const server = await startTestServer(image, { publish: [port] });
    // Named like the test server, so the CI runner's cleanup removes one a crashed run left.
    const registry = `${server.name}-registry`;
    const mail = new MailServer(server, registry, port);
    try {
      docker([
        'run',
        '--detach',
        '--rm',
        '--name',
        registry,
        `--network=container:${server.name}`,
        '--env',
        `REGISTRY_HTTP_ADDR=0.0.0.0:${port}`,
        'registry:3',
      ]);
      await registryAnswers(port);
      for (const [name, tag] of [
        [IMAGE, 'runova-mail:one'],
        [IMAGE, 'runova-mail:two'],
        [BAD, 'runova-mail:bad'],
        [CHANGED, 'runova-mail:changed'],
        [garage, 'garage:one'],
      ]) {
        docker(['tag', name, `127.0.0.1:${port}/${tag}`]);
        try {
          docker(['push', '--quiet', `127.0.0.1:${port}/${tag}`]);
        } finally {
          docker(['rmi', `127.0.0.1:${port}/${tag}`]);
        }
      }
    } catch (error) {
      // The caller never gets this server, so nothing else would stop it. A registry left running
      // outlives the server it shares a network with, and keeps every image pushed to it.
      mail.stop();
      throw error;
    }
    return mail;
  }

  stop(): void {
    try {
      // -v: registry:3 keeps the pushed images in an anonymous volume, which a forced remove leaves
      // behind (--rm only takes it along when the container exits by itself). Each run left a few
      // hundred MB that way, and the CI runner's disk filled up.
      docker(['rm', '--force', '--volumes', this.registry]);
    } catch {
      // Never started, or already gone.
    }
    this.server.stop();
  }

  /** What a person types, as root. A failure comes back with its exit code instead of a throw. */
  run(command: string, input = ''): { code: number; out: string } {
    try {
      const out = docker(
        ['exec', '--interactive', this.server.name, 'sh', '-c', `{ ${command}\n} 2>&1`],
        input,
        1_200_000,
      );
      return { code: 0, out };
    } catch (error) {
      const failed = error as { status?: number; stdout?: string };
      return { code: failed.status ?? -1, out: failed.stdout ?? String(error) };
    }
  }

  ok(command: string, input = ''): string {
    const { code, out } = this.run(command, input);
    expect(code, `${command}\n${out}`).toBe(0);
    return out;
  }

  install(tag: string, options = '--yes') {
    const at = `127.0.0.1:${this.port}`;
    return this.run(
      `RUNOVA_MAIL_IMAGE=${at}/runova-mail:${tag} RUNOVA_GARAGE_IMAGE=${at}/garage:one sh -s -- ${options}`,
      installer,
    );
  }

  /** Asks the mail server's API from the server itself. */
  api(
    method: string,
    path: string,
    body?: unknown,
    token?: string,
  ): { status: number; text: string } {
    const json =
      body === undefined ? '' : `--header 'Content-Type: application/json' --data-binary @-`;
    const auth = token ? `--header 'Authorization: Bearer ${token}'` : '';
    const out = this.ok(
      `curl -sS --request ${method} ${auth} ${json} --write-out '\\n%{http_code}' 'http://127.0.0.1:880/api/v1${path}'`,
      body === undefined ? '' : JSON.stringify(body),
    );
    const at = out.lastIndexOf('\n');
    return { status: Number(out.slice(at + 1)), text: out.slice(0, Math.max(at, 0)) };
  }

  signIn(): string {
    const answer = this.api('POST', '/auth/tokens', {
      email: 'kim@example.com',
      password: PASSWORD,
      client: 'desktop',
      deviceName: 'System test',
    });
    expect(answer.status, answer.text).toBe(200);
    return JSON.parse(answer.text).accessToken;
  }

  sql(statements: string): void {
    this.ok(
      `docker run --rm --interactive --volume runova-mail_mail:/data --entrypoint bun 127.0.0.1:${this.port}/runova-mail:changed /sql.mjs`,
      `${statements};`,
    );
  }

  diagnose(): string {
    const look = (command: string) => this.run(command).out;
    return [
      look('docker ps --all'),
      look('docker logs runova-mail-mail-1 --tail 60'),
      look('docker logs runova-mail-garage-1 --tail 20'),
    ].join('\n');
  }
}

/** An address needs a domain at Cloudflare, so this one goes straight into the database. */
function giveAddress(mail: MailServer): void {
  const domain = randomUUID().toUpperCase();
  const address = randomUUID().toUpperCase();
  mail.sql(
    [
      `INSERT INTO Domains (Id, Name, CreatedAt, Receiving, Sending, SendingRecords, ProviderDomainIsOurs) VALUES ('${domain}', 'example.com', 0, 'notSetUp', 'notSetUp', '[]', 0)`,
      `INSERT INTO Addresses (Id, DomainId, LocalPart, CreatedAt) VALUES ('${address}', '${domain}', 'kim', 0)`,
      `INSERT INTO AddressTargets (AddressId, MailboxId) SELECT '${address}', Id FROM Mailboxes`,
    ].join('; '),
  );
}

/** A draft with a file: a row in the database and an object in Garage. */
function writeDraft(mail: MailServer, subject: string): { id: string; file: string } {
  const token = mail.signIn();
  const id = randomUUID();
  const made = mail.api(
    'PUT',
    `/mail/drafts/${id}`,
    { version: 0, subject, html: '<p onclick="x()">Hello <b>you</b></p>' },
    token,
  );
  expect(made.status, made.text).toBe(200);
  // Cleaned by the helper process, which has to start in the image too.
  expect(JSON.parse(made.text).html).toBe('<p>Hello <b>you</b></p>');
  const content = `The file of ${subject}`;
  mail.ok(
    `curl -fsS --request POST --header 'Authorization: Bearer ${token}' --header 'Content-Type: application/octet-stream' --data-binary @- 'http://127.0.0.1:880/api/v1/mail/drafts/${id}/files?name=a.txt'`,
    content,
  );
  return { id, file: content };
}

function readsBack(mail: MailServer, draft: { id: string; file: string }): boolean {
  const token = mail.signIn();
  const shown = mail.api('GET', `/mail/drafts/${draft.id}`, undefined, token);
  if (shown.status === 404) return false;
  expect(shown.status, shown.text).toBe(200);
  const [file] = JSON.parse(shown.text).files;
  const content = mail.api(
    'GET',
    `/mail/messages/${draft.id}/attachments/${file.index}`,
    undefined,
    token,
  );
  expect(content.text).toBe(draft.file);
  return true;
}

describe.runIf(enabled)('the installer of Runova Mail', () => {
  const running: MailServer[] = [];

  beforeAll(() => {
    if (!process.env.RUNOVA_MAIL_TEST_IMAGE) {
      docker(
        ['build', '--quiet', '--file', join(REPO, 'apps/mail/Dockerfile'), '--tag', IMAGE, REPO],
        undefined,
        1_800_000,
      );
    }
    build(BAD, `FROM ${IMAGE}\nENV Mail__SetupCode=short\nENTRYPOINT ["dotnet", "nothing.dll"]\n`);
    // A newer version that changed the database and then failed.
    build(
      CHANGED,
      [
        'FROM oven/bun:1.4.2-alpine',
        `COPY <<'JS' /sql.mjs`,
        `import { Database } from 'bun:sqlite';`,
        `new Database('/data/mail.db').exec(await Bun.stdin.text());`,
        'JS',
        'USER 1654',
        `ENTRYPOINT ["sh", "-c", "echo \\"INSERT OR IGNORE INTO __EFMigrationsHistory VALUES ('29990101000000_Later', '99')\\" | bun /sql.mjs; exit 1"]`,
      ].join('\n'),
    );
    installer = execFileSync('node', [join(REPO, 'scripts/mail-install.mjs'), '4.9.0'], {
      encoding: 'utf8',
    });
    garage = /^GARAGE_IMAGE=.*'(.+)'\}$/m.exec(installer)?.[1] ?? '';
    for (const image of [garage, 'registry:3']) fetchImage(image);
  }, 2_400_000);

  afterEach((context) => {
    for (const mail of running.splice(0)) {
      if (context.task.result?.state === 'fail') {
        // biome-ignore lint/suspicious/noConsole: the CI log is all there is to see what the server said
        console.log(mail.diagnose());
      }
      mail.stop();
    }
  });

  skipWhenNoServers(images);

  it.each(images)('%s: from nothing to removed again', { timeout: 2_400_000 }, async (image) => {
    const mail = await MailServer.start(image);
    running.push(mail);

    // AC1. The one line.
    expect(mail.run('command -v docker').code).not.toBe(0);
    const first = mail.install('one');
    expect(first.code, first.out).toBe(0);
    const code = /Setup code: {2}([A-Z2-9]{4}(?:-[A-Z2-9]{4}){3})$/m.exec(first.out)?.[1];
    expect(code, first.out).toBeDefined();
    expect(first.out).toMatch(/Address: {5}https?:\/\//);

    // AC2 and AC6. One port, for this server alone, and the secrets in one file only root reads.
    const ports = mail.ok("docker ps --format '{{.Ports}}'");
    expect(ports.match(/[\d.:[\]]+->/g)).toEqual(['127.0.0.1:880->']);
    expect(mail.ok('stat -c %a /opt/runova-mail /opt/runova-mail/.env')).toBe('700\n600');
    const settings = mail.ok('cat /opt/runova-mail/.env');
    const secrets = [
      ...settings.matchAll(/^(?:GARAGE_SECRET_KEY|GARAGE_RPC_SECRET)="(.+)"$/gm),
    ].map((match) => match[1]);
    expect(secrets).toHaveLength(2);
    const seen = first.out + mail.ok('cat /opt/runova-mail/compose.yaml; ps -eo args');
    for (const secret of secrets) {
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      expect(seen).not.toContain(secret);
    }
    expect(mail.ok("docker inspect runova-mail-mail-1 --format '{{.Config.User}}'")).toBe('1654');

    const owner = { email: 'kim@example.com', displayName: 'Kim', password: PASSWORD };
    expect(mail.api('POST', '/setup', { ...owner, code: 'WRONG-CODE-HERE-9999' }).status).toBe(400);
    expect(mail.api('POST', '/setup', { ...owner, code }).status).toBe(201);
    expect(mail.ok('runova-mail setup')).toContain('It is set up already');
    giveAddress(mail);
    const draft = writeDraft(mail, 'The first');

    // AC3. Again, and to a newer version.
    // With a key that is none, which must not stop it.
    const again = mail.install('two', '--yes --key nonsense');
    expect(again.code, again.out).toBe(0);
    expect(again.out).toContain('That is not a key.');
    expect(again.out).toContain('So the mail app shows no notifications yet.');
    expect(mail.run('runova-mail connect nonsense').code).toBe(1);
    expect(mail.ok('cat /opt/runova-mail/.env')).toBe(settings.replace('mail:one', 'mail:two'));
    expect(readsBack(mail, draft)).toBe(true);
    expect(mail.ok('runova-mail status')).toContain('runova-mail:two');

    // AC4. One that does not start at all, and one that changed the data before it failed.
    for (const tag of ['bad', 'changed']) {
      const failed = mail.install(tag);
      expect(failed.code, failed.out).toBe(1);
      expect(failed.out, failed.out).toContain('back at the version before');
      expect(mail.ok('cat /opt/runova-mail/.env')).toContain('runova-mail:two');
      expect(mail.ok('runova-mail status')).toContain('runova-mail:two');
      expect(readsBack(mail, draft)).toBe(true);
    }

    // Back to a backup, and the one after it is gone.
    const name = mail.ok('runova-mail backup').split('\n').at(-1) ?? '';
    expect(name).toMatch(/^runova-mail-\d{8}-\d{6}\.rmb$/);
    expect(mail.ok('runova-mail backups')).toContain(name);
    const later = writeDraft(mail, 'The second');
    mail.ok(`runova-mail restore ${name}`);
    expect(readsBack(mail, draft)).toBe(true);
    expect(readsBack(mail, later)).toBe(false);
    // The same from a file and its key, as after the server was lost.
    const key = mail.ok('runova-mail recovery-key').split('\n').at(-1) ?? '';
    mail.ok(`docker cp runova-mail-mail-1:/data/backups/${name} /root/copy.rmb`);
    expect(mail.run('runova-mail restore /root/copy.rmb', 'WRONG\n').code).toBe(1);
    mail.ok('runova-mail restore /root/copy.rmb', `${key}\n`);
    expect(readsBack(mail, draft)).toBe(true);

    // AC7. Away, back again with everything, and then away for good.
    expect(mail.ok('runova-mail remove')).toContain('runova-mail_mail');
    expect(mail.ok('docker ps --all --quiet')).toBe('');
    const back = mail.install('two');
    expect(back.code, back.out).toBe(0);
    expect(readsBack(mail, draft)).toBe(true);
    expect(mail.run('runova-mail remove --with-data', 'no\n').code).toBe(1);
    expect(readsBack(mail, draft)).toBe(true);
    mail.ok('runova-mail remove --with-data', 'DELETE\n');
    expect(mail.ok('docker volume ls --quiet --filter name=runova-mail; ls /opt')).not.toContain(
      'runova-mail',
    );
  });
});
