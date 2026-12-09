import { describe, expect, it } from 'vitest';
import { coreErrorCode } from '../../../shared/coreErrors';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { FakeCore } from '../../../shared/deploy/testing/fakeCore';
import { DeployProcessWatch, OLDER_CORE } from './service';

/**
 * Suspicious processes (T038) through the fake core: Admins read the evidence and a container's
 * live tree, Kill and Stop go through with no step-up, Mark reviewed resolves the alert, and a core
 * from before this feature turns into a sentence with the way out.
 */

const NOW = Date.UTC(2026, 11, 9, 10, 0);
const SERVER = { serverId: 'srv' };

function setup(roles = ['admin']) {
  const core = new FakeCore(() => NOW);
  core.roles = roles;
  const processes = new DeployProcessWatch({
    links: { call: (_id, work) => work(core.connect() as unknown as ICoreHub) },
    roles: () => roles,
  });
  return { core, processes };
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error);
}

describe('DeployProcessWatch', () => {
  it('lists open evidence, and one piece with its snapshot', async () => {
    const { core, processes } = setup();
    const planted = core.processWatch.plantWebShell();

    const open = await processes.evidence(SERVER);
    const one = await processes.evidence({ ...SERVER, id: planted.id });

    expect(open.openCount).toBe(1);
    expect(open.items[0]?.reasons.map((reason) => reason.text)).toContain(
      'php-fpm started a shell',
    );
    expect(open.items[0]?.snapshot).toBeUndefined();
    expect(one.items[0]?.snapshot?.nodes.some((node) => node.name === 'nc')).toBe(true);
  });

  it('reads a container tree by name, and refuses an Operator', async () => {
    const { processes } = setup();

    const tree = await processes.tree({ ...SERVER, container: 'shop-web-1' });

    expect(tree.containerName).toBe('shop-web-1');
    expect(tree.nodes.find((node) => node.main)?.name).toBe('nginx');
    const refused = await refusal(setup(['operator']).processes.tree(SERVER));
    expect(coreErrorCode(refused)).toBe('forbidden');
  });

  it('kills by pid and start time with no step-up, and passes a refusal back as a problem', async () => {
    const { core, processes } = setup();
    const planted = core.processWatch.plantWebShell();
    const container = planted.containerId as string;

    const killed = await processes.kill({
      ...SERVER,
      container,
      pid: planted.pid,
      startTicks: planted.startTicks,
      evidenceId: planted.id,
    });
    const again = await processes.kill({
      ...SERVER,
      container,
      pid: planted.pid,
      startTicks: planted.startTicks,
    });

    expect(killed.done).toMatch(/^Killed sh/);
    expect(core.processWatch.killed).toEqual([
      { pid: planted.pid, startTicks: planted.startTicks },
    ]);
    expect(again.problems).toEqual(['The process has already ended.']);
  });

  it('stops the container, and Mark reviewed resolves the alert', async () => {
    const { core, processes } = setup();
    const planted = core.processWatch.plantWebShell();

    const stopped = await processes.stop({
      ...SERVER,
      container: planted.containerId as string,
      evidenceId: planted.id,
    });
    const reviewed = await processes.review({ ...SERVER, ids: [planted.id], note: '  ours  ' });

    expect(stopped.done).toMatch(/site it serves is down/);
    expect(core.docker.find('shop-web-1')?.summary.state).toBe('exited');
    expect(reviewed.openCount).toBe(0);
    expect(core.processWatch.reviews[0]?.note).toBe('ours');
    expect(
      [...core.alerts.values()].find((alert) => alert.kind === 'suspiciousProcess')
        ?.resolvedAtUnixMs,
    ).toBe(NOW);
  });

  it('checks the ids and the note before it calls the core', async () => {
    const { core, processes } = setup();

    await expect(processes.review({ ...SERVER, ids: [] })).rejects.toThrow(/between 1 and/);
    await expect(processes.review({ ...SERVER, ids: [1], note: 'x'.repeat(501) })).rejects.toThrow(
      /under 500/,
    );
    await expect(
      processes.kill({ ...SERVER, container: 'shop-web-1', pid: 5, startTicks: 1 }),
    ).rejects.toThrow(/container/);
    expect(core.processWatch.reviews).toEqual([]);
  });

  it('turns a core from before this feature into a sentence', async () => {
    const { core, processes } = setup();
    core.processWatchMissing = true;

    await expect(processes.evidence(SERVER)).rejects.toThrow(OLDER_CORE);
  });
});
