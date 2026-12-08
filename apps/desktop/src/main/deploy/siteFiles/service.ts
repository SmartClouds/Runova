import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { checkExpectReason, MAX_EXPECT_ITEMS } from '../../../shared/deploy/siteFilesValidation';
import type {
  DeploySiteFilePreviewInput,
  DeploySiteFilesExpectInput,
  DeploySiteFilesInput,
  DeploySiteFileUnexpectInput,
  ExpectSiteFilesResult,
  JobInfo,
  SiteFilePreview,
  SiteFilesInfo,
} from '../../../shared/deploySiteFilesTypes';
import { type CoreCallDeps, callCore } from '../coreCalls';

/**
 * Files changed on a website since its deployed release (T032). Every role reads the last check;
 * Operators start one; Admins read a changed file and mark paths as expected. The reason is
 * checked with the form's rule first, and the core checks everything again.
 */

/** What a core without this feature answers to an unknown hub method. */
const MISSING_METHOD = /Method does not exist/i;
export const OLDER_CORE =
  'This server runs an older core that does not check website files. Update the core from the Overview, then try again.';

export class DeploySiteFiles {
  constructor(private readonly deps: CoreCallDeps) {}

  status({ serverId, siteId }: DeploySiteFilesInput): Promise<SiteFilesInfo> {
    return this.call(serverId, (hub) => hub.getSiteFiles(siteId));
  }

  check({ serverId, siteId }: DeploySiteFilesInput): Promise<JobInfo> {
    return this.call(serverId, (hub) => hub.checkSiteFiles(siteId));
  }

  preview({ serverId, ...request }: DeploySiteFilePreviewInput): Promise<SiteFilePreview> {
    return this.call(serverId, (hub) => hub.previewSiteFile(request));
  }

  async expect({
    serverId,
    siteId,
    items,
    reason,
  }: DeploySiteFilesExpectInput): Promise<ExpectSiteFilesResult> {
    const checked = checkExpectReason(reason);
    if (!checked.ok) return { problems: [checked.reason] };
    if (items.length === 0 || items.length > MAX_EXPECT_ITEMS) {
      return { problems: [`Pick between 1 and ${MAX_EXPECT_ITEMS} paths.`] };
    }
    return this.call(serverId, (hub) =>
      hub.expectSiteFiles({ siteId, items, reason: checked.value }),
    );
  }

  unexpect({
    serverId,
    siteId,
    expectationId,
  }: DeploySiteFileUnexpectInput): Promise<SiteFilesInfo> {
    return this.call(serverId, (hub) => hub.removeSiteFileExpectation(siteId, expectationId));
  }

  private async call<T>(serverId: string, work: (hub: ICoreHub) => Promise<T>): Promise<T> {
    try {
      return await callCore(this.deps, serverId, work);
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) {
        throw new Error(OLDER_CORE);
      }
      throw error;
    }
  }
}
