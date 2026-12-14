import {
  type AnyCatalogTemplate,
  catalogWith,
  generateCatalogSecrets,
  renderCatalogApp,
} from '@runova/core';
import { describe, expect, it, vi } from 'vitest';
import { encodeCloudflareError } from '../../shared/cloudflareErrors';
import { encodeCoreError } from '../../shared/coreErrors';
import type {
  DockerStatus,
  JobInfo,
  JobLogLine,
} from '../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import type { MailInstallEvent, MailInstallInput, MailUpdateEvent } from '../../shared/mail/bridge';
import type { JobFeedEvents } from '../deploy/live/feeds';
import { MailInstaller, type MailInstallerDeps } from './installer';
import { type MailAppDeps, MailApps } from './jobs';
import { type Answers, connections, mailServer, problem } from './testing';

const [template] = catalogWith({
  repository: 'ghcr.io/smartclouds/runova-mail',
  tag: '4.9.0',
  digest: `sha256:${'1'.repeat(64)}`,
  platforms: ['linux/amd64'],
  source: 'vendor',
  publisher: 'Runova',
  resolvedAt: '2026-12-14',
}).filter(({ id }) => id === 'runova-mail') as [AnyCatalogTemplate];

const DOCKER: DockerStatus = {
  installed: true,
  running: true,
  composeSupported: true,
  conflictingPackages: [],
  diskLimits: false,
};

const INPUT: MailInstallInput = {
  serverId: 'web-1',
  domain: 'example.com',
  displayName: 'Sam',
  email: ' sam@example.com ',
  password: 'right',
};

type Stacks = MailAppDeps['stacks'];

interface AStack {
  id: string;
  name: string;
  description?: string;
  compose: string;
  liveRevision?: number;
  revisions: number;
  runningContainers: number;
  containers: number;
  code: string;
}

/** What the mail server does for the owner, with everything it remembers. */
interface World {
  version: string;
  owner: string | null;
  code: string;
  token: string | null;
  address: string | null;
  pushKey: string | null;
  backups: number;
  backupProblem: string | null;
  down: boolean;
}

function mailAnswers(world: World, more: Answers): Answers {
  const status = () => ({
    status: 200,
    body: {
      connected: world.token !== null,
      address: world.address
        ? { hostname: world.address, url: `https://${world.address}`, state: 'connecting' }
        : null,
    },
  });
  return {
    'GET /api/v1/health': () =>
      world.down
        ? { status: 503, text: 'Starting' }
        : {
            status: 200,
            body: { status: 'ok', version: world.version, setupRequired: world.owner === null },
          },
    'POST /api/v1/setup': ({ json }) => {
      const { code, email } = json as Record<string, string>;
      if (world.owner) return problem('conflict', 409, 'This server already has an owner.');
      if (code !== world.code) return problem('validation-failed', 400, 'Wrong code.');
      world.owner = email ?? '';
      return { status: 201, body: {} };
    },
    'GET /api/v1/me': () => ({ status: 200, body: {} }),
    'POST /api/v1/auth/step-up': ({ json }) =>
      (json as { password: string }).password === 'right'
        ? { status: 204 }
        : problem('bad-credentials', 401),
    'GET /api/v1/admin/cloudflare': status,
    'PUT /api/v1/admin/cloudflare/token': ({ json }) => {
      world.token = (json as { token: string }).token;
      return status();
    },
    'PUT /api/v1/admin/address': ({ json }) => {
      world.address = (json as { hostname: string }).hostname;
      return status();
    },
    'GET /api/v1/admin/push': () => ({ status: 200, body: { connected: world.pushKey !== null } }),
    'PUT /api/v1/admin/push': ({ json }) => {
      world.pushKey = (json as { key: string }).key;
      return { status: 200, body: {} };
    },
    'GET /api/v1/admin/backups': () => ({
      status: 200,
      body: {
        running: null,
        lastRunAt: world.backups || null,
        lastProblem: world.backupProblem,
      },
    }),
    'POST /api/v1/admin/backups': () => {
      if (!world.backupProblem) world.backups += 1;
      return { status: 202 };
    },
    ...more,
  };
}

/** A server with a core on it, and the mail server that comes up once its app is deployed. */
async function aServer(
  options: {
    docker?: Partial<DockerStatus>;
    stack?: Partial<AStack>;
    world?: Partial<World>;
    answers?: Answers;
    deps?: Partial<MailInstallerDeps>;
    template?: AnyCatalogTemplate | null;
    /** The version that runs after an update. */
    next?: string;
  } = {},
) {
  const world: World = {
    version: '4.8.0',
    owner: null,
    code: '',
    token: null,
    address: null,
    pushKey: null,
    backups: 0,
    backupProblem: null,
    down: false,
    ...options.world,
  };
  const real = await mailServer(mailAnswers(world, options.answers ?? {}));
  const made = connections({ port: real.port });
  const docker = { ...DOCKER, ...options.docker };
  const jobs = new Map<string, { job?: Partial<JobInfo>; error?: string; line?: string }>();
  const did: string[] = [];
  const job = (id: string, end: { job?: Partial<JobInfo>; error?: string; line?: string } = {}) => {
    did.push(id);
    const planned = plans.shift();
    jobs.set(id, planned ?? { job: { state: 'succeeded' }, ...end });
    return { id, kind: 'stack', title: '', state: 'running' } as unknown as JobInfo;
  };
  const plans: { job?: Partial<JobInfo>; error?: string; line?: string }[] = [];

  const render = (port: number) => {
    const result = renderCatalogApp(template, {
      version: template.defaultVersion,
      params: { port },
      secrets: generateCatalogSecrets(template.secrets),
      domain: null,
    });
    if (!result.ok) throw new Error(result.reason);
    return result.render.compose;
  };
  const stacks: AStack[] = [];
  const put = (stack: Partial<AStack>, port = 8480) =>
    stacks.push({
      id: 's1',
      name: 'runova-mail',
      compose: render(port),
      liveRevision: 1,
      revisions: 1,
      runningContainers: 2,
      containers: 2,
      code: world.code,
      ...stack,
    });
  if (options.stack) put(options.stack);
  const stackOf = (id: string) => {
    const stack = stacks.find((one) => one.id === id);
    if (!stack) throw new Error(`no stack ${id}`);
    return stack;
  };

  const apps = new MailApps({
    template: () => (options.template === undefined ? template : options.template),
    stacks: {
      list: async () => stacks,
      get: async (_server: string, id: string) => ({
        stack: stackOf(id),
        revisions: Array.from({ length: stackOf(id).revisions }, (_, at) => ({ number: at + 1 })),
      }),
      files: async (_server: string, id: string) => ({ compose: stackOf(id).compose }),
      deploy: async (_server: string, id: string, revision: number) => {
        const started = job(`deploy ${revision}`);
        stackOf(id).liveRevision = revision;
        return started;
      },
      rollback: async (_server: string, id: string, revision: number) => {
        const started = job(`rollback ${revision}`);
        stackOf(id).liveRevision = revision;
        world.down = false;
        return started;
      },
      revealEnv: async ({ stackId }: { stackId: string }) => {
        did.push('reveal');
        return [{ key: 'MAIL_SETUP_CODE', value: stackOf(stackId).code }];
      },
    } as unknown as Stacks,
    store: {
      install: vi.fn(async (input: Parameters<MailAppDeps['store']['install']>[0]) => {
        world.code = input.secrets.MAIL_SETUP_CODE ?? '';
        put({ name: input.name });
        return { stack: { id: 's1' }, revision: { number: 1 }, job: job('install') };
      }),
      update: vi.fn(async () => {
        const started = job('update');
        Object.assign(stackOf('s1'), { liveRevision: 2, revisions: 2 });
        world.version = options.next ?? world.version;
        return { revision: { number: 2 }, job: started };
      }),
    } as unknown as MailAppDeps['store'],
    watchJob: (_server, id, events: JobFeedEvents) => {
      const end = jobs.get(id) ?? {};
      queueMicrotask(() => {
        events.lines([
          { seq: 1, source: 'out', text: end.line ?? '' },
          { seq: 2, source: 'system', text: 'Done.' },
        ] as unknown as JobLogLine[]);
        events.ended(end as { job?: JobInfo; error?: string });
      });
      return () => undefined;
    },
  });

  const events: string[] = [];
  const tokens = {
    zone: vi.fn(async (name: string) =>
      name === 'example.com' ? ({ accountId: 'home', cloudflareAccountId: 'cf' } as never) : null,
    ),
    mint: vi.fn(async () => ({ token: 'minted', accountId: 'home', tokenId: 't1' })),
    forget: vi.fn(async () => undefined),
  };
  let clock = 0;
  const installer = new MailInstaller({
    state: made.state,
    connections: made.mail,
    docker: {
      status: async () => docker,
      install: async () => {
        Object.assign(docker, DOCKER);
        return job('docker');
      },
    },
    apps,
    tokens,
    serverName: async () => 'Web 1',
    pushKey: async () => 'rmk_1',
    onInstall: ({ step, state, detail }: MailInstallEvent) =>
      events.push(`${step} ${state}${detail ? `: ${detail}` : ''}`),
    onUpdate: ({ step }: MailUpdateEvent) => events.push(step),
    changed: vi.fn(),
    wait: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    ...options.deps,
  });
  return { ...made, installer, events, did, world, real, tokens, docker, plans, stacks };
}

const ends = (events: string[]) => events.filter((event) => !event.endsWith(' running'));

const updatable = (more: Parameters<typeof aServer>[0] = {}) =>
  aServer({
    stack: {},
    ...more,
    world: {
      owner: 'sam@example.com',
      token: 'x',
      pushKey: 'x',
      address: 'mail.a.com',
      ...more?.world,
    },
  }).then(async (all) => {
    const result = await all.installer.install({ ...INPUT, domain: null });
    if (!result.ok) throw new Error(result.message);
    all.events.splice(0);
    all.did.splice(0);
    return { ...all, id: result.server.id };
  });

describe('installing a mail server', () => {
  it('does everything from an empty server to notifications in one go', async () => {
    const { installer, events, did, world, file, real, ways } = await aServer({
      docker: { installed: false, running: false },
    });

    const result = await installer.install(INPUT);

    expect(result).toEqual({
      ok: true,
      unfinished: false,
      server: {
        id: expect.any(String),
        name: 'mail.example.com',
        url: 'https://mail.example.com',
        serverId: 'web-1',
        email: 'sam@example.com',
        signedIn: true,
      },
    });
    expect(events).toEqual(
      ['docker', 'app', 'start', 'owner', 'cloudflare', 'address', 'push'].flatMap((step) => [
        `${step} running`,
        `${step} done`,
      ]),
    );
    expect(did).toEqual(['docker', 'install']);
    expect(world).toMatchObject({
      owner: 'sam@example.com',
      token: 'minted',
      address: 'mail.example.com',
      pushKey: 'rmk_1',
    });
    expect(world.code).toMatch(/^.{20}$/);
    // All of it over SSH, as there was no address before, and nothing secret is written down.
    expect(ways.filter((way) => way.startsWith('address')).length).toBeLessThanOrEqual(2);
    expect(real.seen.length).toBeGreaterThan(5);
    for (const secret of ['right', 'minted', world.code, 'rmk_1'])
      expect(file()).not.toContain(secret);
    expect(JSON.stringify(events)).not.toContain(world.code);
  });

  it('repeats nothing that is done when it runs again', async () => {
    const { installer, did, tokens, real, mail } = await aServer();
    await installer.install(INPUT);
    did.splice(0);
    const before = real.seen.length;

    expect(await installer.install({ ...INPUT, password: '', email: '' })).toMatchObject({
      ok: true,
      unfinished: false,
    });

    expect(did).toEqual([]);
    expect(tokens.mint).toHaveBeenCalledTimes(1);
    expect(real.seen.slice(before).filter(({ method }) => method !== 'GET')).toEqual([]);
    expect(await mail.list()).toHaveLength(1);
  });

  it('goes on with an app that did not start, with its own setup code and port', async () => {
    const { installer, did, state } = await aServer({
      world: { code: 'FROM-THE-SERVER' },
      stack: { liveRevision: undefined, runningContainers: 0, revisions: 3 },
    });

    expect(await installer.install(INPUT)).toMatchObject({ ok: true });
    expect(did).toEqual(['deploy 3', 'reveal']);
    expect((await state.list())[0]).toMatchObject({ port: 8480, label: 'Web 1' });
  });

  it('leaves alone an app that only has the name', async () => {
    const { installer, did } = await aServer({ stack: { compose: 'services: {}' } });
    expect(await installer.install(INPUT)).toMatchObject({ ok: true });
    expect(did).toEqual(['install']);
  });

  it('asks the page for the password of the server, and goes on after that', async () => {
    const asks = new Error(encodeCoreError('stepUpRequired', 'Confirm your password.'));
    let confirmed = false;
    const { installer, docker } = await aServer({ docker: { installed: false, running: false } });
    const broken = await aServer({
      deps: {
        docker: {
          status: async () => {
            if (!confirmed) throw asks;
            return docker.installed ? docker : DOCKER;
          },
          install: vi.fn(),
        },
      },
    });
    await expect(broken.installer.install(INPUT)).rejects.toBe(asks);
    expect(broken.events).toEqual(['docker running', 'docker failed: Confirm your password.']);
    confirmed = true;
    expect(await broken.installer.install(INPUT)).toMatchObject({ ok: true });
    expect(await installer.install(INPUT)).toMatchObject({ ok: true });
  });

  it('says where it stopped and why', async () => {
    const stopped = await aServer({ docker: { running: false, message: 'The disk is full.' } });
    expect(await stopped.installer.install(INPUT)).toEqual({
      ok: false,
      step: 'docker',
      message: 'The disk is full.',
    });

    const other = await aServer({
      docker: { installed: false, running: false, conflictingPackages: ['podman-docker'] },
    });
    expect(await other.installer.install(INPUT)).toMatchObject({
      step: 'docker',
      message: expect.stringContaining('(podman-docker)'),
    });

    const pulled = await aServer();
    pulled.plans.push({ job: { state: 'failed' }, line: 'No space left on device' });
    expect(await pulled.installer.install(INPUT)).toEqual({
      ok: false,
      step: 'app',
      message: 'No space left on device',
    });
    expect(pulled.events.at(-1)).toBe('app failed: No space left on device');

    const old = await aServer({ template: null });
    expect(await old.installer.install(INPUT)).toMatchObject({
      step: 'app',
      message: expect.stringContaining('Update Runova first'),
    });

    const silent = await aServer({ world: { down: true } });
    expect(await silent.installer.install(INPUT)).toMatchObject({
      step: 'start',
      message: expect.stringContaining('does not answer'),
    });
  });

  it('puts what is wrong with the owner next to the field', async () => {
    const weak = await aServer({
      answers: {
        'POST /api/v1/setup': () => ({
          status: 400,
          body: {
            type: 'https://runovahq.com/problems/validation-failed',
            detail: 'Check the form.',
            errors: { password: ['Use at least 12 characters.'] },
          },
        }),
      },
    });
    expect(await weak.installer.install(INPUT)).toEqual({
      ok: false,
      step: 'owner',
      field: 'password',
      message: 'Use at least 12 characters.',
    });

    // The next try only needs a better password.
    const taken = await aServer({ stack: {}, world: { owner: 'kim@example.com' } });
    expect(await taken.installer.install({ ...INPUT, password: 'wrong' })).toMatchObject({
      step: 'owner',
      field: 'password',
      message: expect.stringContaining('has an owner already'),
    });
    expect(await taken.installer.install(INPUT)).toMatchObject({ ok: true });
  });

  it('leaves to the guide what cannot be done by itself', async () => {
    const none = await aServer({ deps: { pushKey: async () => null } });
    const result = await none.installer.install({ ...INPUT, domain: null });
    expect(result).toMatchObject({
      ok: true,
      unfinished: true,
      server: { name: 'Web 1', url: null },
    });
    expect(ends(none.events).slice(-3)).toEqual([
      'cloudflare later: Connect it in the guide.',
      'address later: It needs Cloudflare first.',
      'push later: Sign in to your Runova account, then turn them on under Server.',
    ]);

    const elsewhere = await aServer();
    await elsewhere.installer.install({ ...INPUT, domain: 'other.com' });
    expect(elsewhere.events).toContain(
      'cloudflare later: other.com is in no Cloudflare account that is connected to Runova.',
    );

    const used = await aServer({
      answers: {
        'PUT /api/v1/admin/address': () =>
          problem('in-use', 409, 'mail.example.com is used for something else.'),
      },
    });
    expect(await used.installer.install(INPUT)).toMatchObject({ ok: true, unfinished: true });
    expect(used.events).toContain('address later: mail.example.com is used for something else.');
  });

  it('gives a new Cloudflare token time, and deletes one that is no good', async () => {
    let tries = 0;
    const slow = await aServer({
      answers: {
        'PUT /api/v1/admin/cloudflare/token': () => {
          tries += 1;
          return tries < 3
            ? problem('cloudflare-refused', 400, 'Invalid API Token')
            : { status: 200, body: { connected: true, address: null } };
        },
      },
    });
    expect(await slow.installer.install(INPUT)).toMatchObject({ ok: true, unfinished: false });
    expect(tries).toBe(3);
    expect((await slow.state.list())[0]?.cloudflare).toEqual({ accountId: 'home', tokenId: 't1' });
    expect(slow.tokens.forget).not.toHaveBeenCalled();

    const bad = await aServer({
      answers: {
        'PUT /api/v1/admin/cloudflare/token': () =>
          problem('cloudflare-refused', 400, 'Invalid API Token'),
      },
    });
    expect(await bad.installer.install(INPUT)).toMatchObject({ ok: true, unfinished: true });
    expect(bad.events).toContain('cloudflare later: Invalid API Token');
    expect(bad.tokens.forget).toHaveBeenCalledWith(expect.objectContaining({ tokenId: 't1' }));

    const refused = await aServer();
    refused.tokens.mint.mockRejectedValue(
      new Error(
        encodeCloudflareError('missing-permission', 'It may not make tokens.', 'apiTokens'),
      ),
    );
    await refused.installer.install(INPUT);
    expect(refused.events).toContain('cloudflare later: It may not make tokens.');
  });

  it('does one thing at a time on a server', async () => {
    const { installer } = await aServer();
    const first = installer.install(INPUT);
    await expect(installer.install(INPUT)).rejects.toThrow('working on this mail server already');
    expect(await first).toMatchObject({ ok: true });
  });
});

describe('updating a mail server', () => {
  it('makes a backup, puts the new version there and says which one runs', async () => {
    const { installer, events, did, world, id } = await updatable({ next: '4.9.0' });
    expect(await installer.update(id)).toEqual({ ok: true, version: '4.9.0' });
    expect(events).toEqual(['backup', 'update']);
    expect(did).toEqual(['update']);
    expect(world.backups).toBe(1);
  });

  it('says so when there is nothing newer', async () => {
    const { installer, id } = await updatable();
    expect(await installer.update(id)).toEqual({
      ok: false,
      message: 'There is nothing newer than version 4.8.0 yet.',
    });
  });

  it('goes back when the new version does not start', async () => {
    const { installer, events, did, world, plans, id, stacks } = await updatable();
    plans.push({ job: { state: 'failed', error: 'The app is unhealthy.' } });
    const result = await installer.update(id);
    expect(result).toEqual({
      ok: false,
      message:
        'The new version did not start, so version 4.8.0 runs again with all its mail. The app is unhealthy.',
    });
    expect(events).toEqual(['backup', 'update', 'back']);
    expect(did).toEqual(['update', 'rollback 1']);
    expect(stacks[0]?.liveRevision).toBe(1);
    expect(world.backups).toBe(1);
  });

  it('says it plainly when the old one does not come back either', async () => {
    const { installer, plans, id } = await updatable();
    plans.push({ error: 'Out of memory.' }, { error: 'Still out of memory.' });
    expect(await installer.update(id)).toMatchObject({
      ok: false,
      message: expect.stringMatching(/neither did the old one\. Still out of memory\. The backup/),
    });
  });

  it('changes nothing without a backup', async () => {
    const { installer, did, id } = await updatable({
      world: { backupProblem: 'The disk is full.' },
    });
    expect(await installer.update(id)).toEqual({
      ok: false,
      message: 'Nothing was changed, as there is no backup. The disk is full.',
    });
    expect(did).toEqual([]);
  });

  it('only updates what Runova installed', async () => {
    const { installer, stacks, id, state, mail } = await updatable();
    expect((await mail.list())[0]?.url).toBe('https://mail.a.com');
    stacks.splice(0);
    expect(await installer.update(id)).toMatchObject({
      message: expect.stringContaining('did not install this mail server'),
    });
    await state.patch(id, { serverId: null });
    expect(await installer.update(id)).toMatchObject({
      message: expect.stringContaining('does not know which server'),
    });
  });
});
