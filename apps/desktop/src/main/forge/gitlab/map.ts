import type { MergeMethod } from '@runova/core';
import type {
  GithubLabel,
  GithubPrListItem,
  GithubWorkflowRunInfo,
  PipelineConclusion,
  PipelineRunStatus,
} from '../../../shared/apiTypes';

/**
 * GitLab's answers in the shapes the screens already know from GitHub (E137). All pure: no
 * request is made from here, so each reading of a state can be tested by itself.
 */

export interface GitlabUser {
  id?: number;
  username: string;
  name?: string;
}

export interface GitlabPipeline {
  id: number;
  iid: number;
  project_id: number;
  sha: string;
  ref: string;
  status: string;
  source?: string;
  name?: string | null;
  created_at: string;
  updated_at: string;
  web_url: string;
}

export interface GitlabMergeFields {
  detailed_merge_status?: string;
  merge_status?: string;
  has_conflicts?: boolean;
}

export interface GitlabApprovals {
  approved?: boolean;
  approvals_left?: number | null;
  approved_by?: unknown[];
}

const JOB_STATES: Record<string, [PipelineRunStatus, PipelineConclusion]> = {
  created: ['pending', null],
  preparing: ['pending', null],
  waiting_for_resource: ['waiting', null],
  waiting_for_callback: ['waiting', null],
  scheduled: ['waiting', null],
  pending: ['queued', null],
  running: ['in_progress', null],
  canceling: ['in_progress', null],
  success: ['completed', 'success'],
  failed: ['completed', 'failure'],
  canceled: ['completed', 'cancelled'],
  skipped: ['completed', 'skipped'],
  // Nothing runs until somebody presses play, so it is not "running" either.
  manual: ['completed', 'action_required'],
};

/** A pipeline's or a job's status. Both use the same words. */
export function jobState(status: string): {
  status: PipelineRunStatus;
  conclusion: PipelineConclusion;
} {
  const [mapped, conclusion] = JOB_STATES[status] ?? ['unknown', null];
  return { status: mapped, conclusion };
}

/** Whether a merge request can go in, as `mergeBlockers` in core reads it. */
export function mergeState(mr: GitlabMergeFields): { mergeable: string; mergeStateStatus: string } {
  const detailed = mr.detailed_merge_status;
  if (mr.has_conflicts || detailed === 'conflict' || mr.merge_status === 'cannot_be_merged') {
    return { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' };
  }
  if (detailed === 'mergeable' || (!detailed && mr.merge_status === 'can_be_merged')) {
    return { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' };
  }
  if (!detailed || ['checking', 'unchecked', 'preparing', 'approvals_syncing'].includes(detailed)) {
    return { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' };
  }
  if (detailed === 'need_rebase') return { mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' };
  return { mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' };
}

/**
 * GitLab calls a merge request "approved" when nobody has to approve it, which is not what a
 * person means by it. Here it takes an approval, and none still missing.
 */
export function reviewDecisionOf(
  mr: GitlabMergeFields,
  approvals: GitlabApprovals | null,
): GithubPrListItem['reviewDecision'] {
  if (mr.detailed_merge_status === 'requested_changes') return 'CHANGES_REQUESTED';
  if ((approvals?.approvals_left ?? 0) > 0 || mr.detailed_merge_status === 'not_approved') {
    return 'REVIEW_REQUIRED';
  }
  return (approvals?.approved_by?.length ?? 0) > 0 ? 'APPROVED' : null;
}

/** The ways of merging a project allows, the one it prefers first. */
export function mergeMethodsOf(project: {
  merge_method?: string;
  squash_option?: string;
}): MergeMethod[] {
  // Both other methods put the commits on top of the target first, which is a rebase.
  const plain: MergeMethod =
    project.merge_method === 'ff' || project.merge_method === 'rebase_merge' ? 'rebase' : 'merge';
  switch (project.squash_option) {
    case 'never':
      return [plain];
    case 'always':
      return ['squash'];
    case 'default_on':
      return ['squash', plain];
    default:
      return [plain, 'squash'];
  }
}

export function labelsOf(
  labels: readonly (string | { name: string; color?: string })[] | undefined,
): GithubLabel[] {
  return (labels ?? []).map((label) => {
    if (typeof label === 'string') return { name: label, color: '' };
    const color = /^#?([0-9a-f]{6})$/i.exec(label.color ?? '')?.[1] ?? '';
    return { name: label.name, color };
  });
}

/** The branch a pipeline ran on. A merge request's own ref is shown as `!12`. */
export function branchOf(ref: string): string {
  const mr = /^refs\/merge-requests\/(\d+)\//.exec(ref);
  return mr ? `!${mr[1]}` : ref;
}

/** A pipeline as a run of the project's one workflow, with the commit's title when it is known. */
export function toRun(
  pipeline: GitlabPipeline,
  commitTitles: ReadonlyMap<string, string>,
): GithubWorkflowRunInfo {
  const headBranch = branchOf(pipeline.ref);
  return {
    id: pipeline.id,
    workflowId: pipeline.project_id,
    name: 'Pipeline',
    displayTitle:
      pipeline.name?.trim() || commitTitles.get(pipeline.sha) || `Pipeline on ${headBranch}`,
    runNumber: pipeline.iid,
    headBranch,
    ...jobState(pipeline.status),
    htmlUrl: pipeline.web_url,
    createdAt: pipeline.created_at,
    updatedAt: pipeline.updated_at,
    ...(pipeline.source ? { event: pipeline.source } : {}),
    headSha: pipeline.sha,
  };
}
