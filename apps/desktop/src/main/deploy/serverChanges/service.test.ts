import { describe, expect, it } from 'vitest';
import { coreErrorCode } from '../../../shared/coreErrors';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { FAKE_CORE_PASSWORD, FakeCore } from '../../../shared/deploy/testing/fakeCore';
import { DeployServerChanges, OLDER_CORE } from './service';

/**
 * The Server changes card (T037) through the fake core: Admins read and filter, "This was me"
 * and Undo only after a step-up, Undo sends the saved key's fingerprint so the core keeps it, and
 * a core from before this feature turned into a sentence with the way out.
 */

const NOW = Date.UTC(2026, 11, 9, 10, 0);
const PLANTED = 'SHA256:AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/AbCdE';
const SAVED = 'SHA256:ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210+/ZyXwV';
const SERVER = { serverId: 'srv' };

function setup(roles = ['admin'], appKey: () => Promise<string | undefined> = async () => SAVED) {
  const core = new FakeCore(() => NOW);
  core.roles = roles;
  const changes = new DeployServerChanges({
    links: { call: (_id, work) => work(core.connect() as unknown as ICoreHub) },
    roles: () => roles,
    appKeyFingerprint: appKey,
  });
  return { core, changes };
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error);
}

describe('DeployServerChanges', () => {
  it('lists what waits, filters by kind and shows every status on request', async () => {
    const { core, changes } = setup();
    const key = core.serverChanges.plantKey(PLANTED);
    core.serverChanges.plant({
      kind: 'cron',
      summary: 'New cron line in /etc/cron.d/x: * * * * * root /tmp/x',
    });
    core.serverChanges.changes[1]!.status = 'accepted';

    const waiting = await changes.report(SERVER);
    const cron = await changes.report({ ...SERVER, kind: 'cron', all: true });

    expect(waiting.changes.map((row) => row.id)).toEqual([key.id]);
    expect(waiting.watched.map((place) => place.label)).toContain('Scheduled jobs (cron)');
    expect(cron.changes.map((row) => row.kind)).toEqual(['cron']);
  });

  it('checks now as an Admin, and not as an Operator', async () => {
    const { core, changes } = setup();

    await changes.check(SERVER);

    expect(core.serverChanges.checks).toBe(1);
    const refused = await refusal(setup(['operator']).changes.report(SERVER));
    expect(coreErrorCode(refused)).toBe('forbidden');
  });

  it('accepts a change only after a step-up, with the note, and the alert resolves', async () => {
    const { core, changes } = setup();
    const key = core.serverChanges.plantKey(PLANTED);
    expect(
      [...core.alerts.values()].some((a) => a.kind === 'serverChanged' && !a.resolvedAtUnixMs),
    ).toBe(true);

    const refused = await refusal(changes.accept({ ...SERVER, ids: [key.id] }));
    const accepted = await changes.accept({
      ...SERVER,
      ids: [key.id, key.id],
      note: '  my laptop  ',
      password: FAKE_CORE_PASSWORD,
    });

    expect(coreErrorCode(refused)).toBe('stepUpRequired');
    expect(accepted.problems).toEqual([]);
    expect(accepted.report.changes).toEqual([]);
    expect(core.serverChanges.changes[0]).toMatchObject({ status: 'accepted', note: 'my laptop' });
    expect(
      [...core.alerts.values()].every((a) => a.kind !== 'serverChanged' || a.resolvedAtUnixMs),
    ).toBe(true);
  });

  it('checks the ids and the note before calling the core', async () => {
    const { changes } = setup();

    await expect(changes.accept({ ...SERVER, ids: [] })).rejects.toThrow('Pick between 1 and 500');
    await expect(
      changes.accept({ ...SERVER, ids: [1], note: 'two\nlines', password: FAKE_CORE_PASSWORD }),
    ).rejects.toThrow('one line');
  });

  it('undoes an added key after a step-up and sends the saved key so the core keeps that one', async () => {
    const { core, changes } = setup();
    const key = core.serverChanges.plantKey(PLANTED);
    const saved = core.serverChanges.plantKey(SAVED, 'runova');

    const undone = await changes.undo({ ...SERVER, id: key.id, password: FAKE_CORE_PASSWORD });
    const kept = await changes.undo({ ...SERVER, id: saved.id });

    expect(undone.problems).toEqual([]);
    expect(core.serverChanges.changes[0]?.status).toBe('undone');
    expect(kept.problems[0]).toContain('the app signs in');
    expect(core.serverChanges.undoKeys).toEqual([SAVED, SAVED]);
  });

  it('still undoes when the saved key cannot be read, and sends no fingerprint', async () => {
    const { core, changes } = setup(['owner'], async () => {
      throw new Error('ENOENT');
    });
    const key = core.serverChanges.plantKey(PLANTED);

    const undone = await changes.undo({ ...SERVER, id: key.id, password: FAKE_CORE_PASSWORD });

    expect(undone.problems).toEqual([]);
    expect(core.serverChanges.undoKeys).toEqual([undefined]);
  });

  it('turns a core from before this feature into the way out', async () => {
    const { core, changes } = setup();
    core.serverChangesMissing = true;

    await expect(changes.report(SERVER)).rejects.toThrow(OLDER_CORE);
  });
});
