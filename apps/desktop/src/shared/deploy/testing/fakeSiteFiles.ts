import type {
  ExpectSiteFilesRequest,
  ExpectSiteFilesResult,
  JobInfo,
  JobKind,
  SiteFileChangeInfo,
  SiteFilePreview,
  SiteFilePreviewRequest,
  SiteFilesInfo,
} from '../protocol/generated/Runova.ServerCore.Contracts';
import { checkExpectReason, isNewScript, MAX_EXPECT_ITEMS } from '../siteFilesValidation';

/**
 * Files changed on the pretend server's websites (T032). A test sets a site's last check with
 * `report`, and a file's preview with `previews`. Marking follows the core: an exact path hides
 * its change, a folder hides what is under it except a new script, and the reason is required.
 */

export interface FakeSiteFilesDeps {
  now: () => number;
  userName: () => string;
  startJob: (kind: JobKind, title: string, options: { resource?: string }) => JobInfo;
}

function under(path: string, folder: string): boolean {
  return folder === '/' || path === folder || path.startsWith(`${folder}/`);
}

export class FakeSiteFiles {
  /** Each site's state as GetSiteFiles answers it; a site missing here does not exist. */
  readonly sites = new Map<string, SiteFilesInfo>();
  /** What PreviewSiteFile answers, by `<siteId>:<path>`. */
  readonly previews = new Map<string, SiteFilePreview>();
  /** The checks started, by site. */
  readonly checks: string[] = [];
  private nextId = 1;

  constructor(private readonly deps: FakeSiteFilesDeps) {}

  /** A site whose last check found these changes on release 3 of "shop". */
  report(siteId: string, changes: SiteFileChangeInfo[], patch: Partial<SiteFilesInfo> = {}): void {
    this.sites.set(siteId, {
      siteId,
      coverage: 'releaseAndContainers',
      hasManifest: true,
      changes,
      expected: [],
      release: 3,
      app: 'shop',
      deployedAtUnixMs: this.deps.now() - 86_400_000,
      checkedAtUnixMs: this.deps.now() - 60_000,
      checkedRelease: 3,
      releaseFolder: '/var/lib/runova/stacks/0a1b/revisions/3',
      ...patch,
    });
  }

  status(siteId: string): SiteFilesInfo {
    const site = this.sites.get(siteId);
    if (!site) throw new Error('There is no such website.');
    return site;
  }

  check(siteId: string): JobInfo {
    this.status(siteId);
    this.checks.push(siteId);
    return this.deps.startJob('fileCheck', `Check the files of ${siteId}`, {
      resource: `site:${siteId}`,
    });
  }

  preview(request: SiteFilePreviewRequest): SiteFilePreview {
    const site = this.status(request.siteId);
    if (!site.changes.some((change) => change.path === request.path)) {
      throw new Error("That file is not in the website's changes. Check the files again first.");
    }
    return (
      this.previews.get(`${request.siteId}:${request.path}`) ?? {
        path: request.path,
        size: 0,
        binary: false,
        truncated: false,
        text: '',
        originalKept: false,
      }
    );
  }

  expect(request: ExpectSiteFilesRequest): ExpectSiteFilesResult {
    const site = this.status(request.siteId);
    const reason = checkExpectReason(request.reason ?? '');
    const problems: string[] = [];
    if (!reason.ok) problems.push(reason.reason);
    if (request.items.length === 0 || request.items.length > MAX_EXPECT_ITEMS) {
      problems.push(`Pick between 1 and ${MAX_EXPECT_ITEMS} paths.`);
    }
    if (problems.length > 0 || !reason.ok) return { problems };
    for (const item of request.items) {
      this.nextId += 1;
      site.expected.push({
        id: this.nextId,
        source: item.source,
        path: item.path,
        folder: item.folder,
        reason: reason.value,
        createdBy: this.deps.userName(),
        createdAtUnixMs: this.deps.now(),
      });
    }
    site.changes = site.changes.filter(
      (change) =>
        !site.expected.some(
          (e) =>
            e.source === change.source &&
            (e.folder
              ? under(change.path, e.path) && !isNewScript(change)
              : e.path === change.path),
        ),
    );
    return { problems: [], files: site };
  }

  removeExpectation(siteId: string, expectationId: number): SiteFilesInfo {
    const site = this.status(siteId);
    site.expected = site.expected.filter((expectation) => expectation.id !== expectationId);
    return site;
  }
}
