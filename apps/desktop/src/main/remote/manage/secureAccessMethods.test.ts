import { MANAGE_METHODS } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import { encodeCloudflareError } from '../../../shared/cloudflareErrors';
import { encodeCoreError } from '../../../shared/coreErrors';
import type { SecureAccessPlan, SecureAccessRun } from '../../../shared/secureAccessTypes';
import { type ManageSecureAccessDeps, secureAccessMethods } from './secureAccessMethods';
import { ManageError } from './session';

/**
 * Secure access for a phone (E187): the same run the desktop's card starts, asked for by the names
 * of things. The ids Cloudflare gives them stay on the computer.
 */

const context = { phone: { key: 'k', name: 'Runova app', scopes: ['cloudflare' as const] } };
const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';

const PLAN: SecureAccessPlan = {
  state: 'off',
  cloudflare: 'ready',
  zones: [{ id: ZONE, name: 'example.com' }],
  suggestedLabel: 'runova-prod',
  sshWay: 'cloudflare',
  risks: [{ kind: 'mail', name: 'mail.example.com' }],
  canCloseSsh: true,
  problem: null,
  now: null,
  run: null,
};

const RUN: SecureAccessRun = {
  serverId: 'srv-1',
  kind: 'on',
  state: 'running',
  domain: 'runova-prod.example.com',
  steps: [{ id: 'check', state: 'running' }],
  startedAt: 5,
  choice: { zoneId: ZONE, label: 'runova-prod', ssh: 'cloudflare', acceptRisks: false },
};

function deps(access: Partial<ManageSecureAccessDeps['secureAccess']> = {}) {
  return {
    access: vi.fn(async () => ({
      state: 'signed-in' as const,
      user: { userName: 'sam', roles: ['Owner'], twoFactorEnabled: false },
    })),
    secureAccess: {
      plan: vi.fn(async () => PLAN),
      check: vi.fn(async () => PLAN),
      checkName: vi.fn(async () => ({ state: 'free' as const, message: null })),
      start: vi.fn(async () => RUN),
      turnOff: vi.fn(async () => ({ ...RUN, kind: 'off' as const, choice: null })),
      status: vi.fn(() => null as SecureAccessRun | null),
      ...access,
    },
  } satisfies ManageSecureAccessDeps;
}

const call = (d: ManageSecureAccessDeps, method: string, params: unknown = { serverId: 'srv-1' }) =>
  secureAccessMethods(d)[method](params, context);

const START = {
  serverId: 'srv-1',
  zone: 'example.com',
  label: 'runova-prod',
  closeSsh: true,
  acceptRisks: false,
};

describe('secure access for a phone', () => {
  it('names every call in the protocol, under the Cloudflare scope', () => {
    for (const name of Object.keys(secureAccessMethods(deps()))) {
      expect(MANAGE_METHODS[name]?.scope, name).toBe('cloudflare');
    }
    expect(MANAGE_METHODS['cloudflare.secureAccessStart'].risk).toBe('danger');
    expect(MANAGE_METHODS['cloudflare.secureAccessOff'].risk).toBe('danger');
  });

  it('describes the server without a single Cloudflare id', async () => {
    const d = deps({ status: vi.fn(() => ({ ...RUN, state: 'failed' as const, error: 'No.' })) });

    const answer = await call(d, 'cloudflare.secureAccess');

    expect(answer).toMatchObject({
      role: 'owner',
      signedIn: true,
      plan: { zones: ['example.com'], suggestedLabel: 'runova-prod', risks: PLAN.risks },
      run: { state: 'failed', error: 'No.', ssh: 'cloudflare' },
    });
    expect(JSON.stringify(answer)).not.toContain(ZONE);
  });

  it('only follows the run while it goes on', async () => {
    const d = deps({ status: vi.fn(() => RUN) });

    expect(await call(d, 'cloudflare.secureAccess')).toMatchObject({
      plan: null,
      run: { state: 'running', steps: [{ id: 'check', state: 'running', note: null }] },
    });
    expect(d.secureAccess.plan).not.toHaveBeenCalled();
  });

  it('says in words why the server could not be read, and what the token lacks', async () => {
    const unread = deps({
      plan: vi.fn(async () => {
        throw new Error(encodeCoreError('forbidden', 'Your role cannot do that.'));
      }),
    });
    expect(await call(unread, 'cloudflare.secureAccess')).toMatchObject({
      plan: null,
      problem: 'Your role cannot do that.',
    });

    const lacking = deps({
      plan: vi.fn(async () => ({
        ...PLAN,
        problem: encodeCloudflareError('missing-permission', 'It needs one more.', 'tunnel'),
      })),
    });
    expect(await call(lacking, 'cloudflare.secureAccess')).toMatchObject({
      plan: { problem: 'It needs one more.' },
    });
  });

  it('starts with the way SSH closes on this server, and leaves it open when asked to', async () => {
    const d = deps();
    await call(d, 'cloudflare.secureAccessStart', START);
    expect(d.secureAccess.start).toHaveBeenLastCalledWith({
      serverId: 'srv-1',
      zoneId: ZONE,
      label: 'runova-prod',
      ssh: 'cloudflare',
      acceptRisks: false,
    });

    await call(d, 'cloudflare.secureAccessStart', { ...START, closeSsh: false });
    expect(d.secureAccess.start).toHaveBeenLastCalledWith(expect.objectContaining({ ssh: 'open' }));
  });

  it('never closes SSH on a core that cannot open it again', async () => {
    const d = deps({ plan: vi.fn(async () => ({ ...PLAN, canCloseSsh: false })) });

    await call(d, 'cloudflare.secureAccessStart', START);

    expect(d.secureAccess.start).toHaveBeenCalledWith(expect.objectContaining({ ssh: 'open' }));
  });

  it('asks for the password only when the core wants it, and passes it on', async () => {
    const start = vi
      .fn()
      .mockRejectedValueOnce(new Error(encodeCoreError('stepUpRequired', 'Confirm.')))
      .mockResolvedValueOnce(RUN);
    const d = deps({ start });

    expect(await call(d, 'cloudflare.secureAccessStart', START)).toEqual({
      run: null,
      proof: 'Confirm.',
    });
    expect(
      await call(d, 'cloudflare.secureAccessStart', { ...START, password: 'pw' }),
    ).toMatchObject({ run: { state: 'running' }, proof: null });
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ password: 'pw' }));
  });

  it('tries a failed run again with what it was asked for', async () => {
    const choice = { zoneId: ZONE, label: 'core', ssh: 'open' as const, acceptRisks: true };
    const on = deps({ status: vi.fn(() => ({ ...RUN, state: 'failed' as const, choice })) });
    await call(on, 'cloudflare.secureAccessRetry');
    expect(on.secureAccess.start).toHaveBeenCalledWith({ serverId: 'srv-1', ...choice });

    const off = deps({
      status: vi.fn(() => ({
        ...RUN,
        kind: 'off' as const,
        state: 'failed' as const,
        choice: null,
      })),
    });
    await call(off, 'cloudflare.secureAccessRetry');
    expect(off.secureAccess.turnOff).toHaveBeenCalledWith({ serverId: 'srv-1' });

    await expect(call(deps(), 'cloudflare.secureAccessRetry')).rejects.toThrow(/nothing to try/i);
  });

  it('turns it off, checks it, and looks a name up', async () => {
    const d = deps();
    expect(await call(d, 'cloudflare.secureAccessOff')).toMatchObject({ run: { kind: 'off' } });
    expect(await call(d, 'cloudflare.secureAccessCheck')).toMatchObject({ plan: { state: 'off' } });
    expect(
      await call(d, 'cloudflare.secureAccessName', {
        serverId: 'srv-1',
        zone: 'example.com',
        label: 'core',
      }),
    ).toEqual({ state: 'free', message: null });
    expect(d.secureAccess.checkName).toHaveBeenCalledWith({
      serverId: 'srv-1',
      zoneId: ZONE,
      label: 'core',
    });
  });

  it.each([
    ['no server', { ...START, serverId: undefined }],
    ['a zone that is not there', { ...START, zone: 'evil.example' }],
    ['a name with a dot', { ...START, label: 'a.b' }],
    ['no word on SSH', { ...START, closeSsh: undefined }],
    ['no word on the sites', { ...START, acceptRisks: 'yes' }],
  ])('refuses %s', async (_, params) => {
    const d = deps();
    await expect(call(d, 'cloudflare.secureAccessStart', params)).rejects.toBeInstanceOf(
      ManageError,
    );
    expect(d.secureAccess.start).not.toHaveBeenCalled();
  });
});
