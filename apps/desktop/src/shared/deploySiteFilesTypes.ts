import type {
  ExpectSiteFilesResult,
  JobInfo,
  SiteFileChangeInfo,
  SiteFileChangeKind,
  SiteFileExpectationInfo,
  SiteFileExpectItem,
  SiteFilePreview,
  SiteFileSource,
  SiteFilesCoverage,
  SiteFilesInfo,
  SiteFilesProgress,
} from './deploy/protocol/generated/Runova.ServerCore.Contracts';

/**
 * Files changed on a website since its deployed release (T032). Every role reads what changed;
 * Operators start a check; Admins read a changed file and mark paths as expected, with a reason.
 */

export type {
  ExpectSiteFilesResult,
  JobInfo,
  SiteFileChangeInfo,
  SiteFileChangeKind,
  SiteFileExpectationInfo,
  SiteFileExpectItem,
  SiteFilePreview,
  SiteFileSource,
  SiteFilesCoverage,
  SiteFilesInfo,
  SiteFilesProgress,
};

export interface DeploySiteFilesInput {
  serverId: string;
  siteId: string;
}

export interface DeploySiteFilePreviewInput extends DeploySiteFilesInput {
  source: SiteFileSource;
  path: string;
  container?: string;
}

export interface DeploySiteFilesExpectInput extends DeploySiteFilesInput {
  items: SiteFileExpectItem[];
  reason: string;
}

export interface DeploySiteFileUnexpectInput extends DeploySiteFilesInput {
  expectationId: number;
}
