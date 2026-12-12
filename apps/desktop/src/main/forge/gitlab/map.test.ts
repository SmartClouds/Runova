import { describe, expect, it } from 'vitest';
import { jobState, labelsOf, mergeMethodsOf, mergeState, reviewDecisionOf, toRun } from './map';

/** GitLab's words for states, as the ones the screens already understand. */

describe('jobState', () => {
  it.each([
    ['created', 'pending', null],
    ['waiting_for_resource', 'waiting', null],
    ['preparing', 'pending', null],
    ['pending', 'queued', null],
    ['scheduled', 'waiting', null],
    ['running', 'in_progress', null],
    ['canceling', 'in_progress', null],
    ['success', 'completed', 'success'],
    ['failed', 'completed', 'failure'],
    ['canceled', 'completed', 'cancelled'],
    ['skipped', 'completed', 'skipped'],
    ['manual', 'completed', 'action_required'],
    ['something_new', 'unknown', null],
  ])('reads %s', (status, expected, conclusion) => {
    expect(jobState(status)).toEqual({ status: expected, conclusion });
  });
});

describe('mergeState', () => {
  it.each([
    ['mergeable', 'MERGEABLE', 'CLEAN'],
    ['conflict', 'CONFLICTING', 'DIRTY'],
    ['need_rebase', 'MERGEABLE', 'BEHIND'],
    ['checking', 'UNKNOWN', 'UNKNOWN'],
    ['unchecked', 'UNKNOWN', 'UNKNOWN'],
    ['ci_must_pass', 'MERGEABLE', 'BLOCKED'],
    ['discussions_not_resolved', 'MERGEABLE', 'BLOCKED'],
    ['not_approved', 'MERGEABLE', 'BLOCKED'],
  ])('reads %s', (detailed, mergeable, mergeStateStatus) => {
    expect(mergeState({ detailed_merge_status: detailed })).toEqual({
      mergeable,
      mergeStateStatus,
    });
  });

  it('reads the older field, and conflicts whatever else is said', () => {
    expect(mergeState({ merge_status: 'can_be_merged' }).mergeable).toBe('MERGEABLE');
    expect(mergeState({ merge_status: 'cannot_be_merged' }).mergeable).toBe('CONFLICTING');
    expect(
      mergeState({ detailed_merge_status: 'draft_status', has_conflicts: true }).mergeable,
    ).toBe('CONFLICTING');
  });
});

describe('reviewDecisionOf', () => {
  it('only calls it approved when somebody approved and nobody is missing', () => {
    expect(reviewDecisionOf({}, { approved: true, approved_by: [] })).toBeNull();
    expect(reviewDecisionOf({}, { approved_by: [{}], approvals_left: 0 })).toBe('APPROVED');
    expect(reviewDecisionOf({}, { approved_by: [{}], approvals_left: 1 })).toBe('REVIEW_REQUIRED');
    expect(reviewDecisionOf({ detailed_merge_status: 'not_approved' }, null)).toBe(
      'REVIEW_REQUIRED',
    );
    expect(
      reviewDecisionOf({ detailed_merge_status: 'requested_changes' }, { approved_by: [{}] }),
    ).toBe('CHANGES_REQUESTED');
  });
});

describe('mergeMethodsOf', () => {
  it('offers what the project allows and nothing else', () => {
    expect(mergeMethodsOf({ merge_method: 'merge', squash_option: 'default_off' })).toEqual([
      'merge',
      'squash',
    ]);
    expect(mergeMethodsOf({ merge_method: 'merge', squash_option: 'default_on' })).toEqual([
      'squash',
      'merge',
    ]);
    expect(mergeMethodsOf({ merge_method: 'merge', squash_option: 'never' })).toEqual(['merge']);
    expect(mergeMethodsOf({ merge_method: 'merge', squash_option: 'always' })).toEqual(['squash']);
    expect(mergeMethodsOf({ merge_method: 'ff', squash_option: 'default_off' })).toEqual([
      'rebase',
      'squash',
    ]);
    expect(mergeMethodsOf({ merge_method: 'rebase_merge', squash_option: 'never' })).toEqual([
      'rebase',
    ]);
    expect(mergeMethodsOf({})).toEqual(['merge', 'squash']);
  });
});

describe('labelsOf', () => {
  it('takes labels with and without their details, and only real colours', () => {
    expect(
      labelsOf([{ name: 'bug', color: '#d73a4a' }, 'plain', { name: 'x', color: 'red' }]),
    ).toEqual([
      { name: 'bug', color: 'd73a4a' },
      { name: 'plain', color: '' },
      { name: 'x', color: '' },
    ]);
    expect(labelsOf(undefined)).toEqual([]);
  });
});

describe('toRun', () => {
  const pipeline = {
    id: 900,
    iid: 12,
    project_id: 5,
    sha: 'abc',
    ref: 'main',
    status: 'failed',
    source: 'push',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:05:00Z',
    web_url: 'https://gitlab.com/team/app/-/pipelines/900',
  };

  it('is a run of the one pipeline a project has', () => {
    expect(toRun(pipeline, new Map([['abc', 'Fix the start']]))).toEqual({
      id: 900,
      workflowId: 5,
      name: 'Pipeline',
      displayTitle: 'Fix the start',
      runNumber: 12,
      headBranch: 'main',
      status: 'completed',
      conclusion: 'failure',
      htmlUrl: pipeline.web_url,
      createdAt: pipeline.created_at,
      updatedAt: pipeline.updated_at,
      event: 'push',
      headSha: 'abc',
    });
  });

  it('uses the pipeline name, and shows a merge request ref the way people know it', () => {
    const run = toRun(
      { ...pipeline, name: 'Nightly', ref: 'refs/merge-requests/7/head', source: 'schedule' },
      new Map(),
    );
    expect(run).toMatchObject({ displayTitle: 'Nightly', headBranch: '!7', event: 'schedule' });
    expect(toRun({ ...pipeline, source: 'web' }, new Map()).displayTitle).toBe('Pipeline on main');
  });
});
