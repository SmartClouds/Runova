import type { CloudflareZone } from '../../shared/cloudflareTypes';
import type { CloudflareService } from '../deploy/cloudflare/service';

/**
 * A Cloudflare token of the mail server's own (E161), made with the account token of this computer,
 * which never leaves it. The new one can do what the mail server needs in the account of the domain,
 * and nothing else. The groups are those of `CloudflareRights` in the mail server.
 */

const ZONE_GROUPS = ['Zone Read', 'DNS Write', 'Email Routing Rules Write', 'Zone Settings Write'];
const ACCOUNT_GROUPS = ['Workers Scripts Write', 'Cloudflare Tunnel Write'];
const ZONE_SCOPE = 'com.cloudflare.api.account.zone';
const ACCOUNT_SCOPE = 'com.cloudflare.api.account';

export interface MailToken {
  token: string;
  /** The connected account it was made with, as Runova calls it. */
  accountId: string;
  tokenId: string;
}

export class MailCloudflareTokens {
  constructor(private readonly cloudflare: Pick<CloudflareService, 'useApi' | 'allZones'>) {}

  async zone(name: string): Promise<CloudflareZone | null> {
    return (await this.cloudflare.allZones()).find((zone) => zone.name === name) ?? null;
  }

  async mint(
    zone: Pick<CloudflareZone, 'accountId' | 'cloudflareAccountId'>,
    serverName: string,
  ): Promise<MailToken> {
    const groups = await this.cloudflare.useApi(zone.accountId, 'apiTokens', async (api) => {
      const page = await api.user.tokens.permissionGroups.list();
      return page.result;
    });
    const pick = (names: string[], scope: string) =>
      names.map((name) => {
        const group = groups.find(
          (one) => one.name === name && one.scopes?.some((has) => has === scope),
        );
        if (!group?.id) throw new Error(`Cloudflare did not list its permission "${name}".`);
        return { id: group.id };
      });
    const account = `${ACCOUNT_SCOPE}.${zone.cloudflareAccountId}`;
    const created = await this.cloudflare.useApi(zone.accountId, 'apiTokens', (api) =>
      api.user.tokens.create({
        name: `Runova Mail on ${serverName}`.slice(0, 120),
        policies: [
          {
            effect: 'allow',
            // Every zone of the account, so a domain that is added later takes one press too.
            resources: { [account]: { [`${ZONE_SCOPE}.*`]: '*' } },
            permission_groups: pick(ZONE_GROUPS, ZONE_SCOPE),
          },
          {
            effect: 'allow',
            resources: { [account]: '*' },
            permission_groups: pick(ACCOUNT_GROUPS, ACCOUNT_SCOPE),
          },
        ],
      }),
    );
    if (!created.value || !created.id)
      throw new Error('Cloudflare made the token but did not return it.');
    return { token: created.value, tokenId: created.id, accountId: zone.accountId };
  }

  async forget({ accountId, tokenId }: { accountId: string; tokenId: string }): Promise<void> {
    await this.cloudflare.useApi(accountId, 'apiTokens', (api) => api.user.tokens.delete(tokenId));
  }
}
