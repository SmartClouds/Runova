import { ipcRenderer } from 'electron';
import type {
  DeploySiteFilePreviewInput,
  DeploySiteFilesExpectInput,
  DeploySiteFilesInput,
  DeploySiteFileUnexpectInput,
  ExpectSiteFilesResult,
  JobInfo,
  SiteFilePreview,
  SiteFilesInfo,
} from '../shared/deploySiteFilesTypes';
import { IPC } from '../shared/ipcChannels';

/**
 * Files changed on a website since its release (T032). A missing role comes back as
 * `[core:forbidden]`.
 */
export function createDeploySiteFiles() {
  return {
    status: (input: DeploySiteFilesInput): Promise<SiteFilesInfo> =>
      ipcRenderer.invoke(IPC.deploySiteFiles.status, input),
    check: (input: DeploySiteFilesInput): Promise<JobInfo> =>
      ipcRenderer.invoke(IPC.deploySiteFiles.check, input),
    preview: (input: DeploySiteFilePreviewInput): Promise<SiteFilePreview> =>
      ipcRenderer.invoke(IPC.deploySiteFiles.preview, input),
    expect: (input: DeploySiteFilesExpectInput): Promise<ExpectSiteFilesResult> =>
      ipcRenderer.invoke(IPC.deploySiteFiles.expect, input),
    unexpect: (input: DeploySiteFileUnexpectInput): Promise<SiteFilesInfo> =>
      ipcRenderer.invoke(IPC.deploySiteFiles.unexpect, input),
  };
}
