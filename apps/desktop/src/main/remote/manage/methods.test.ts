import type { Project } from '@runova/core';
import { MANAGE_METHODS } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { ManageDeployDeps } from './deployMethods';
import type { ManageGitDeps } from './gitMethods';
import { createManageMethods, type ManageMethodDeps } from './methods';
import type {
  ManageErrorTrackingDeps,
  ManageMonitoringDeps,
  ManagePipelineDeps,
} from './opsMethods';
import type { ManageStreamSink } from './session';
import type { ManageStatusDeps } from './statusMethods';
import type { ManageVaultDeps } from './vaultMethods';

const context = { phone: { key: 'k', name: 'Runova app', scopes: ['core' as const] } };

function deps(change: Partial<ManageMethodDeps> = {}): ManageMethodDeps {
  return {
    listProjects: async () => [],
    setProjectArchived: async () => {
      throw new Error('not used');
    },
    phoneIcon: async () => null,
    listTerminals: async () => [],
    terminalShell: () => 'bash',
    attachTerminal: async () => ({ data: 'screen', cols: 120, rows: 30 }),
    onTerminalOutput: () => () => undefined,
    onTerminalExit: () => () => undefined,
    writeTerminal: () => undefined,
    terminalProcesses: async () => [],
    attach: {} as never,
    chat: {} as never,
    git: {} as ManageGitDeps,
    status: {} as ManageStatusDeps,
    dashboard: {} as never,
    vault: {} as ManageVaultDeps,
    deploy: {} as ManageDeployDeps,
    traffic: {} as never,
    sshGuard: { access: async () => ({}) as never, guard: {} as never },
    processWatch: { access: async () => ({}) as never, processes: {} as never },
    cloudflare: {
      service: {} as never,
      servers: async () => [],
      emailGate: {} as never,
      publicIp: async () => null,
      serverOps: {} as never,
    },
    cloudflareOrigin: {} as never,
    secureAccess: {} as never,
    forgetPhone: async () => undefined,
    setPhoneSealKey: async () => undefined,
    monitoring: {} as ManageMonitoringDeps,
    pipelines: {} as ManagePipelineDeps,
    errorTracking: {} as ManageErrorTrackingDeps,
    studio: { service: vi.fn(), onEvent: () => () => undefined, now: () => 0 } as never,
    agents: {} as never,
    clis: {} as never,
    tasks: {} as never,
    teams: {} as never,
    ...change,
  };
}

it('has a handler for every method a phone is told about', () => {
  const { calls, streams } = createManageMethods(deps());
  const handled = new Set([...Object.keys(calls), ...Object.keys(streams)]);
  expect(Object.keys(MANAGE_METHODS).filter((name) => !handled.has(name))).toEqual([]);
});

describe('phone.forget', () => {
  it('forgets the phone that asked and no other', async () => {
    const forgetPhone = vi.fn(async () => undefined);

    await createManageMethods(deps({ forgetPhone })).calls['phone.forget'](undefined, context);

    expect(forgetPhone).toHaveBeenCalledWith('k');
  });
});

describe('phone.setSealKey', () => {
  const publicKey = Buffer.alloc(32, 7).toString('base64url');

  it('records the key against the phone that sent it', async () => {
    const setPhoneSealKey = vi.fn(async () => undefined);

    await createManageMethods(deps({ setPhoneSealKey })).calls['phone.setSealKey'](
      { publicKey },
      context,
    );

    expect(setPhoneSealKey).toHaveBeenCalledWith('k', publicKey);
  });

  it.each([
    ['nothing', undefined],
    ['the wrong type', { publicKey: 7 }],
    ['the wrong length', { publicKey: Buffer.alloc(16, 7).toString('base64url') }],
    ['not base64url', { publicKey: 'a b+c/' }],
  ])('refuses %s', async (_name, params) => {
    const setPhoneSealKey = vi.fn(async () => undefined);
    const call = createManageMethods(deps({ setPhoneSealKey })).calls['phone.setSealKey'];

    await expect(call(params, context)).rejects.toThrow('That is not a key.');
    expect(setPhoneSealKey).not.toHaveBeenCalled();
  });
});

function sink() {
  const events: unknown[] = [];
  const bytes: string[] = [];
  const ended: unknown[][] = [];
  const stream: ManageStreamSink = {
    event: (value) => events.push(value),
    binary: (payload) => bytes.push(Buffer.from(payload).toString('utf8')),
    end: (...args) => ended.push(args),
  };
  return { stream, events, bytes, ended };
}

function project(change: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Website',
    description: 'The shop front',
    agentType: 'claude-code',
    folderPath: 'C:\\Users\\sam\\secret-client\\website',
    tags: ['web'],
    pinned: true,
    archived: false,
    iconDataUrl: `data:image/png;base64,${'A'.repeat(50_000)}`,
    iconBgColor: '#102030',
    iconColor: '#ffffff',
    repoUrl: 'https://github.com/acme/website',
    prompt: 'private standing prompt',
    notes: 'private notes',
    ...change,
  } as Project;
}

describe('projects.list', () => {
  it('gives the phone what it shows and leaves paths, prompts and large icons behind', async () => {
    const phoneIcon = vi.fn(async () => 'data:image/png;base64,c21hbGw=');
    const methods = createManageMethods(
      deps({ listProjects: vi.fn(async () => [project()]), phoneIcon }),
    );

    const result = await methods.calls['projects.list'](undefined, context);

    expect(result).toEqual([
      {
        id: 'p1',
        name: 'Website',
        description: 'The shop front',
        tags: ['web'],
        agentType: 'claude-code',
        agentLabel: 'Claude Code',
        pinned: true,
        archived: false,
        icon: 'data:image/png;base64,c21hbGw=',
        iconBgColor: '#102030',
        iconColor: '#ffffff',
        hasRepository: true,
      },
    ]);
    expect(phoneIcon).toHaveBeenCalledWith(project().iconDataUrl);
    expect(JSON.stringify(result)).not.toContain('secret-client');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(JSON.stringify(result)).not.toContain('AAAA');
  });

  it('sends no icon when the project has none or it will not shrink', async () => {
    const phoneIcon = vi.fn(async () => null);
    const methods = createManageMethods(
      deps({
        listProjects: vi.fn(async () => [
          project({ id: 'a', iconDataUrl: null }),
          project({ id: 'b' }),
        ]),
        phoneIcon,
      }),
    );

    const result = (await methods.calls['projects.list'](undefined, context)) as {
      icon: string | null;
    }[];

    expect(result.map((p) => p.icon)).toEqual([null, null]);
    expect(phoneIcon).toHaveBeenCalledTimes(1);
  });

  it('names an agent it does not know by its id', async () => {
    const methods = createManageMethods(
      deps({
        listProjects: vi.fn(async () => [
          project({ agentType: 'generic' }),
          project({ id: 'p2', agentType: 'something-new' as never, description: undefined }),
        ]),
      }),
    );

    const result = (await methods.calls['projects.list'](undefined, context)) as {
      agentLabel: string;
      description: string;
    }[];

    expect(result.map((p) => p.agentLabel)).toEqual(['Generic', 'something-new']);
    expect(result[1]?.description).toBe('');
  });

  it('says plainly when a project has no repository', async () => {
    const methods = createManageMethods(
      deps({ listProjects: vi.fn(async () => [project({ repoUrl: undefined })]) }),
    );

    const result = (await methods.calls['projects.list'](undefined, context)) as {
      hasRepository: boolean;
    }[];

    expect(result[0]?.hasRepository).toBe(false);
  });
});

describe('projects.setArchived', () => {
  it('archives the project it names and answers with it as the phone sees it', async () => {
    const setProjectArchived = vi.fn(async () =>
      project({ archived: true, pinned: false, iconDataUrl: null }),
    );
    const call = createManageMethods(deps({ setProjectArchived })).calls['projects.setArchived'];

    const result = await call({ projectId: 'p1', archived: true }, context);

    expect(setProjectArchived).toHaveBeenCalledWith('p1', true);
    expect(result).toMatchObject({ id: 'p1', archived: true, pinned: false });
    expect(JSON.stringify(result)).not.toContain('secret-client');
  });

  it('brings one back', async () => {
    const setProjectArchived = vi.fn(async () => project());
    const call = createManageMethods(deps({ setProjectArchived })).calls['projects.setArchived'];

    await call({ projectId: 'p1', archived: false }, context);

    expect(setProjectArchived).toHaveBeenCalledWith('p1', false);
  });

  it.each([
    ['nothing', undefined],
    ['no project', { archived: true }],
    ['an empty project', { projectId: '', archived: true }],
    ['a flag that is not one', { projectId: 'p1', archived: 'yes' }],
  ])('refuses %s', async (_name, params) => {
    const setProjectArchived = vi.fn(async () => project());
    const call = createManageMethods(deps({ setProjectArchived })).calls['projects.setArchived'];

    await expect(call(params, context)).rejects.toThrow(
      'Say which project, and whether to archive it.',
    );
    expect(setProjectArchived).not.toHaveBeenCalled();
  });

  it('says so when the project is gone', async () => {
    const setProjectArchived = vi.fn(async () => null);
    const call = createManageMethods(deps({ setProjectArchived })).calls['projects.setArchived'];

    await expect(call({ projectId: 'p9', archived: true }, context)).rejects.toThrow(
      'That project is no longer on this computer.',
    );
  });
});

describe('terminals.follow', () => {
  it('attaches without a size, so the phone can never resize the desktop terminal', async () => {
    const attachTerminal = vi.fn(deps().attachTerminal);
    const methods = createManageMethods(deps({ attachTerminal, terminalShell: () => 'zsh' }));

    await methods.streams['terminals.follow']({ sessionId: 's1' }, sink().stream, context);

    expect(attachTerminal).toHaveBeenCalledWith('s1', 'zsh');
    expect(Object.keys(attachTerminal.mock.calls[0] ?? [])).toHaveLength(2);
  });

  it('sends the screen first and then the output as it comes', async () => {
    let emit: (data: string) => void = () => undefined;
    const { stream, events, bytes } = sink();
    const methods = createManageMethods(
      deps({
        onTerminalOutput: (_id, listener) => {
          emit = listener;
          return () => undefined;
        },
      }),
    );

    await methods.streams['terminals.follow']({ sessionId: 's1' }, stream, context);
    emit('hello');

    expect(events).toEqual([{ snapshot: { data: 'screen', cols: 120, rows: 30 } }]);
    expect(bytes).toEqual(['hello']);
  });

  it('starts listening only once attached, so nothing is shown twice', async () => {
    const order: string[] = [];
    const methods = createManageMethods(
      deps({
        attachTerminal: async () => {
          order.push('attached');
          return { data: '', cols: 80, rows: 24 };
        },
        onTerminalOutput: () => {
          order.push('listening');
          return () => undefined;
        },
      }),
    );

    await methods.streams['terminals.follow']({ sessionId: 's1' }, sink().stream, context);

    expect(order).toEqual(['attached', 'listening']);
  });

  it('stops listening when the phone does', async () => {
    const stopOutput = vi.fn();
    const stopExit = vi.fn();
    const methods = createManageMethods(
      deps({ onTerminalOutput: () => stopOutput, onTerminalExit: () => stopExit }),
    );

    const stop = await methods.streams['terminals.follow'](
      { sessionId: 's1' },
      sink().stream,
      context,
    );
    stop();

    expect(stopOutput).toHaveBeenCalledTimes(1);
    expect(stopExit).toHaveBeenCalledTimes(1);
  });

  it('ends the stream when the shell exits', async () => {
    let exit: () => void = () => undefined;
    const { stream, ended } = sink();
    const methods = createManageMethods(
      deps({
        onTerminalExit: (_id, listener) => {
          exit = listener;
          return () => undefined;
        },
      }),
    );

    await methods.streams['terminals.follow']({ sessionId: 's1' }, stream, context);
    exit();

    expect(ended).toEqual([[]]);
  });

  it('says so when that terminal is gone', async () => {
    const methods = createManageMethods(deps({ attachTerminal: async () => null }));

    await expect(
      methods.streams['terminals.follow']({ sessionId: 's1' }, sink().stream, context),
    ).rejects.toMatchObject({ code: 'bad-params', message: 'That terminal has ended.' });
  });

  it.each([[undefined], [{}], [{ sessionId: 7 }], [{ sessionId: '' }]])(
    'turns down bad parameters: %j',
    async (params) => {
      const methods = createManageMethods(deps());

      await expect(
        methods.streams['terminals.follow'](params, sink().stream, context),
      ).rejects.toMatchObject({ code: 'bad-params' });
    },
  );
});

describe('terminals.write', () => {
  it('types into the terminal', async () => {
    const writeTerminal = vi.fn();
    const methods = createManageMethods(deps({ writeTerminal }));

    await methods.calls['terminals.write']({ sessionId: 's1', data: 'ls\r' }, context);

    expect(writeTerminal).toHaveBeenCalledWith('s1', 'ls\r');
  });

  it('turns down something too long to be typing', async () => {
    const writeTerminal = vi.fn();
    const methods = createManageMethods(deps({ writeTerminal }));

    await expect(
      Promise.resolve().then(() =>
        methods.calls['terminals.write']({ sessionId: 's1', data: 'x'.repeat(70_000) }, context),
      ),
    ).rejects.toMatchObject({ code: 'bad-params' });
    expect(writeTerminal).not.toHaveBeenCalled();
  });
});

describe('terminals.list and processes', () => {
  it('passes the list through', async () => {
    const terminal = {
      sessionId: 's1',
      title: 'Claude',
      projectId: 'p1',
      cliId: 'claude',
      status: 'needs-input',
      createdAt: 5,
      chat: true,
    } as const;
    const methods = createManageMethods(deps({ listTerminals: async () => [terminal] }));

    await expect(methods.calls['terminals.list'](undefined, context)).resolves.toEqual([terminal]);
  });

  it("asks for one terminal's processes", async () => {
    const terminalProcesses = vi.fn(async () => []);
    const methods = createManageMethods(deps({ terminalProcesses }));

    await methods.calls['terminals.processes']({ sessionId: 's1' }, context);

    expect(terminalProcesses).toHaveBeenCalledWith('s1');
  });
});
