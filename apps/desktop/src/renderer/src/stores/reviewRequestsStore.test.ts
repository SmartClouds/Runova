import type { RequestedReviewFinding, RequestedReviewResult } from '@shared/apiTypes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  reviewKey,
  startRequestedReview,
  useReviewRequestsStore,
  validFindings,
} from './reviewRequestsStore';

const FINDINGS: RequestedReviewFinding[] = [
  {
    id: 'f1',
    path: 'src/a.ts',
    line: 2,
    severity: 'major',
    title: 'Bug',
    body: 'Fix it.',
    onDiff: true,
  },
  {
    id: 'f2',
    path: 'src/b.ts',
    line: null,
    severity: 'nit',
    title: 'Name',
    body: 'Rename.',
    onDiff: false,
  },
];

const KEY = reviewKey('Acme/App', 7);
const requestedReview = vi.fn<(...args: unknown[]) => Promise<RequestedReviewResult>>();
const cancelAi = vi.fn();

function draft() {
  return useReviewRequestsStore.getState().drafts[KEY];
}

function start() {
  return startRequestedReview({
    projectId: 'p1',
    repo: 'Acme/App',
    number: 7,
    commitId: 'abc1234',
    input: { instructions: 'Go.', cliId: 'claude-code' },
  });
}

beforeEach(() => {
  useReviewRequestsStore.setState({ drafts: {} });
  requestedReview.mockReset();
  cancelAi.mockReset();
  Object.assign(window, {
    runova: { pullRequests: { requestedReview, cancelAi } },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('reviewRequestsStore', () => {
  it('keys a pull request by repository and number, whatever the case', () => {
    expect(reviewKey('Acme/App', 7)).toBe(reviewKey('acme/app', 7));
    expect(reviewKey('acme/app', 7)).not.toBe(reviewKey('acme/app', 8));
  });

  it('runs a review in the background and keeps its findings, all undecided', async () => {
    requestedReview.mockResolvedValue({
      ok: true,
      summary: 'One bug.',
      findings: FINDINGS,
      unstructured: false,
      cliName: 'Claude Code',
    });

    const running = start();
    expect(draft()).toMatchObject({ phase: 'running', commitId: 'abc1234' });
    const [projectId, requestId, input] = requestedReview.mock.calls[0];
    expect(projectId).toBe('p1');
    expect(typeof requestId).toBe('string');
    expect(input).toEqual({
      repo: 'Acme/App',
      number: 7,
      instructions: 'Go.',
      cliId: 'claude-code',
    });
    await running;

    expect(draft()).toMatchObject({
      phase: 'ready',
      summary: 'One bug.',
      cliName: 'Claude Code',
      findings: FINDINGS,
      decisions: { f1: 'pending', f2: 'pending' },
      event: 'COMMENT',
    });
    expect(validFindings(draft())).toEqual([]);
  });

  it('records a failure, and forgets a cancelled run', async () => {
    requestedReview.mockResolvedValueOnce({ ok: false, error: 'No CLI.' });
    await start();
    expect(draft()).toMatchObject({ phase: 'failed', error: 'No CLI.' });

    requestedReview.mockResolvedValueOnce({ ok: false, cancelled: true });
    await start();
    expect(draft()).toBeUndefined();
  });

  it('cancels a running review and ignores its late answer', async () => {
    let answer: (result: RequestedReviewResult) => void = () => undefined;
    requestedReview.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const running = start();
    const { requestId } = draft();
    useReviewRequestsStore.getState().cancel(KEY);
    expect(cancelAi).toHaveBeenCalledWith(requestId);
    expect(draft()).toBeUndefined();
    answer({ ok: true, summary: 'late', findings: FINDINGS });
    await running;
    expect(draft()).toBeUndefined();
  });

  it('triages findings: valid, dismissed, edited, and all at once', async () => {
    requestedReview.mockResolvedValue({ ok: true, summary: 'S', findings: FINDINGS });
    await start();
    const store = useReviewRequestsStore.getState();

    store.decide(KEY, 'f1', 'valid');
    store.decide(KEY, 'f2', 'dismissed');
    expect(validFindings(draft()).map((finding) => finding.id)).toEqual(['f1']);

    store.editFinding(KEY, 'f1', { body: 'Use <= here.' });
    expect(validFindings(draft())[0]).toMatchObject({ title: 'Bug', body: 'Use <= here.' });

    store.decideAll(KEY, 'valid');
    expect(validFindings(draft())).toHaveLength(2);

    store.setSummary(KEY, 'New summary');
    store.setEvent(KEY, 'REQUEST_CHANGES');
    expect(draft()).toMatchObject({ summary: 'New summary', event: 'REQUEST_CHANGES' });
  });

  it('marks the review posted and can start over', async () => {
    requestedReview.mockResolvedValue({ ok: true, summary: 'S', findings: FINDINGS });
    await start();
    useReviewRequestsStore.getState().posted(KEY, {
      url: 'https://github.com/acme/app/pull/7#r1',
      inlineComments: 1,
      folded: false,
    });
    expect(draft()).toMatchObject({
      phase: 'posted',
      postedUrl: 'https://github.com/acme/app/pull/7#r1',
      inlineComments: 1,
      folded: false,
    });
    useReviewRequestsStore.getState().discard(KEY);
    expect(draft()).toBeUndefined();
  });

  it('starts a second review in place of the first one', async () => {
    let first: (result: RequestedReviewResult) => void = () => undefined;
    requestedReview.mockReturnValueOnce(
      new Promise((resolve) => {
        first = resolve;
      }),
    );
    const running = start();
    const firstId = draft().requestId;
    requestedReview.mockResolvedValueOnce({ ok: true, summary: 'second', findings: [] });
    await start();
    expect(cancelAi).toHaveBeenCalledWith(firstId);
    first({ ok: true, summary: 'first', findings: [] });
    await running;
    expect(draft()).toMatchObject({ phase: 'ready', summary: 'second' });
  });
});
