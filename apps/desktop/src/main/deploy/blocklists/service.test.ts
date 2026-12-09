import { describe, expect, it } from 'vitest';
import { coreErrorCode } from '../../../shared/coreErrors';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { FakeCore } from '../../../shared/deploy/testing/fakeCore';
import { DeployBlocklists, OLDER_CORE } from './service';

/**
 * Shared blocklists (T039) through the fake core: anyone reads and checks, an Owner turns a
 * source on only with a step-up, an Admin turns it off, the API key goes in and never comes back,
 * and a core from before this feature turns into a sentence with the way out.
 */

const NOW = Date.UTC(2026, 11, 9, 10, 0);
const SERVER = { serverId: 'srv' };
const PROOF = { password: 'correct horse battery staple' };
const KEY = 'abc123DEF456ghi789JKL012mno345PQ';

function setup(roles = ['owner']) {
  const core = new FakeCore(() => NOW);
  core.roles = roles;
  const lists = new DeployBlocklists({
    links: { call: (_id, work) => work(core.connect() as unknown as ICoreHub) },
    roles: () => roles,
  });
  return { core, lists };
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error);
}

describe('DeployBlocklists', () => {
  it('lists every source off for a Viewer', async () => {
    const { lists } = setup(['viewer']);

    const info = await lists.list('srv');

    expect(info.sources.map((source) => source.id)).toEqual([
      'spamhaus-drop',
      'firehol-level1',
      'abuseipdb',
    ]);
    expect(info.sources.every((source) => !source.enabled && source.state === 'off')).toBe(true);
    expect(info.sources.every((source) => source.terms.startsWith('https://'))).toBe(true);
  });

  it('turns a source on only with a step-up, then checks a listed address', async () => {
    const { lists } = setup();

    const without = await refusal(lists.enable({ ...SERVER, sourceId: 'firehol-level1' }));
    const turned = await lists.enable({ ...SERVER, sourceId: 'firehol-level1', ...PROOF });
    const listed = await lists.check({ ...SERVER, address: '45.148.10.77' });
    const clean = await lists.check({ ...SERVER, address: '198.51.100.20' });

    expect(coreErrorCode(without)).toBe('stepUpRequired');
    expect(turned.problems).toEqual([]);
    expect(turned.blocklists.sources.find((s) => s.id === 'firehol-level1')?.state).toBe('ok');
    expect(listed.matches.map((m) => [m.sourceName, m.network])).toEqual([
      ['FireHOL level 1', '45.148.10.0/24'],
    ]);
    expect(clean.matches).toEqual([]);
  });

  it('refuses an Admin turning a source on, and lets an Admin turn it off and update', async () => {
    const owner = setup();
    await owner.lists.enable({ ...SERVER, sourceId: 'spamhaus-drop', ...PROOF });
    const admin = new DeployBlocklists({
      links: { call: (_id, work) => work(owner.core.connect() as unknown as ICoreHub) },
      roles: () => ['admin'],
    });
    owner.core.roles = ['admin'];

    const refused = await refusal(
      admin.enable({ ...SERVER, sourceId: 'firehol-level1', ...PROOF }),
    );
    const updated = await admin.refresh('srv');
    const off = await admin.disable({ ...SERVER, sourceId: 'spamhaus-drop' });

    expect(coreErrorCode(refused)).toBe('forbidden');
    expect(updated.problems).toEqual([]);
    expect(off.blocklists.sources.every((source) => !source.enabled)).toBe(true);
    expect(off.blocklists.inUse).toBe(0);
  });

  it('saves the AbuseIPDB key with a step-up and only learns that one is saved', async () => {
    const { core, lists } = setup();

    const saved = await lists.saveKey({
      ...SERVER,
      sourceId: 'abuseipdb',
      key: ` ${KEY} `,
      ...PROOF,
    });

    expect(core.blocklists.storedKey('abuseipdb')).toBe(KEY);
    expect(JSON.stringify(saved)).not.toContain(KEY);
    expect(saved.blocklists.sources.find((s) => s.id === 'abuseipdb')?.hasKey).toBe(true);
  });

  it('checks a key here before it leaves the computer', async () => {
    const { core, lists } = setup();

    const bad = await refusal(
      lists.saveKey({ ...SERVER, sourceId: 'abuseipdb', key: 'short', ...PROOF }),
    );

    expect((bad as Error).message).toMatch(/does not look like an API key/);
    expect(core.blocklists.storedKey('abuseipdb')).toBeNull();
  });

  it('says what to do on a core from before shared blocklists', async () => {
    const { core, lists } = setup();
    core.blocklistsMissing = true;

    const refused = await refusal(lists.list('srv'));

    expect((refused as Error).message).toBe(OLDER_CORE);
  });
});
