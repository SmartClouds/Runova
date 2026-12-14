import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CloudflareService } from '../deploy/cloudflare/service';
import { MailCloudflareTokens } from './cloudflareToken';

const ZONE = 'com.cloudflare.api.account.zone';
const ACCOUNT = 'com.cloudflare.api.account';
const GROUPS = [
  { id: 'g1', name: 'Zone Read', scopes: [ZONE] },
  { id: 'wrong', name: 'DNS Write', scopes: ['com.cloudflare.edge.r2.bucket'] },
  { id: 'g2', name: 'DNS Write', scopes: [ZONE] },
  { id: 'g3', name: 'Email Routing Rules Write', scopes: [ZONE] },
  { id: 'g4', name: 'Zone Settings Write', scopes: [ZONE] },
  { id: 'g5', name: 'Workers Scripts Write', scopes: [ACCOUNT] },
  { id: 'g6', name: 'Cloudflare Tunnel Write', scopes: [ACCOUNT] },
  { id: 'g7', name: 'Account Settings Write', scopes: [ACCOUNT] },
];
const zone = { name: 'example.com', accountId: 'home', cloudflareAccountId: 'cf-1' };

function tokens(groups = GROUPS, made: object = { id: 't1', value: 'the-token' }) {
  const api = {
    user: {
      tokens: {
        permissionGroups: { list: async () => ({ result: groups }) },
        create: vi.fn(async (_body: unknown) => made),
        delete: vi.fn(async (_id: string) => ({})),
      },
    },
  };
  const used: unknown[] = [];
  const service = {
    allZones: async () => [zone],
    useApi: async (account: string, permission: string, work: (a: typeof api) => unknown) => {
      used.push([account, permission]);
      return work(api);
    },
  } as unknown as CloudflareService;
  return { tokens: new MailCloudflareTokens(service), api: api.user.tokens, used };
}

describe('the Cloudflare token of a mail server', () => {
  it('can do what the mail server needs in the account of the domain, and nothing else', async () => {
    const { tokens: made, api, used } = tokens();

    expect(await made.mint(zone, 'Web 1')).toEqual({
      token: 'the-token',
      tokenId: 't1',
      accountId: 'home',
    });
    expect(api.create).toHaveBeenCalledWith({
      name: 'Runova Mail on Web 1',
      policies: [
        {
          effect: 'allow',
          resources: { [`${ACCOUNT}.cf-1`]: { [`${ZONE}.*`]: '*' } },
          permission_groups: [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }, { id: 'g4' }],
        },
        {
          effect: 'allow',
          resources: { [`${ACCOUNT}.cf-1`]: '*' },
          permission_groups: [{ id: 'g5' }, { id: 'g6' }],
        },
      ],
    });
    expect(used).toEqual([
      ['home', 'apiTokens'],
      ['home', 'apiTokens'],
    ]);
  });

  it('asks for the rights the mail server checks', () => {
    const rights = readFileSync(
      join(__dirname, '../../../../mail/server/src/Runova.Mail/Cloudflare/CloudflareRights.cs'),
      'utf8',
    );
    const named = [...rights.matchAll(/new\("\w+",.*"([^"]+)"\);/g)].map((match) => match[1]);
    expect(named.sort()).toEqual(
      GROUPS.slice(0, 7)
        .filter(({ id }) => id !== 'wrong')
        .map(({ name }) => name)
        .sort(),
    );
  });

  it('says what Cloudflare did not give', async () => {
    await expect(tokens(GROUPS.slice(0, 5)).tokens.mint(zone, 'a')).rejects.toThrow(
      'its permission "Workers Scripts Write"',
    );
    await expect(tokens(GROUPS, { id: 't1' }).tokens.mint(zone, 'a')).rejects.toThrow(
      'did not return it',
    );
  });

  it('finds the zone of a domain, and deletes a token', async () => {
    const { tokens: made, api } = tokens();
    expect(await made.zone('example.com')).toBe(zone);
    expect(await made.zone('other.com')).toBeNull();
    await made.forget({ accountId: 'home', tokenId: 't1' });
    expect(api.delete).toHaveBeenCalledWith('t1');
  });
});
