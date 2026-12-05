import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type ReviewDraft, useReviewRequestsStore } from '@/stores/reviewRequestsStore';
import { renderWithProviders } from '../../../../../../../test/renderer/renderWithProviders';
import { finding, project } from '../testing/fixtures';
import { SubmitReviewBar } from './SubmitReviewBar';

/** Sending the valid findings to the coworker's pull request as one GitHub review. */

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

const KEY = 'acme/app#21';
const FINDINGS = [
  finding(),
  finding({ id: 'f2', line: 90, title: 'Far away', onDiff: false, severity: 'minor' }),
  finding({ id: 'f3', title: 'Not real', severity: 'nit' }),
];

function seed(overrides: Partial<ReviewDraft> = {}) {
  useReviewRequestsStore.setState({
    drafts: {
      [KEY]: {
        phase: 'ready',
        requestId: null,
        startedAt: Date.now(),
        commitId: 'abc1234',
        cliName: 'Claude Code',
        summary: 'Two things.',
        unstructured: false,
        findings: FINDINGS,
        decisions: { f1: 'valid', f2: 'valid', f3: 'dismissed' },
        event: 'COMMENT',
        ...overrides,
      },
    },
  });
}

function renderBar(
  submit: unknown = { ok: true, url: 'https://github.com/r/1', inlineComments: 1, folded: false },
) {
  return renderWithProviders(
    <SubmitReviewBar project={project} repo="acme/app" number={21} reviewId={KEY} />,
    { bridge: { 'github.submitReview': submit } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

describe('SubmitReviewBar', () => {
  it('says what will be posted and where', () => {
    renderBar();
    expect(screen.getByText('2 valid')).toBeInTheDocument();
    expect(screen.getByText('1 inline · 1 in summary')).toBeInTheDocument();
  });

  it('posts the valid findings as one review with the chosen verdict', async () => {
    const { user, bridge } = renderBar();
    await user.click(screen.getByRole('button', { name: 'Request changes' }));
    expect(useReviewRequestsStore.getState().drafts[KEY].event).toBe('REQUEST_CHANGES');
    await user.click(screen.getByRole('button', { name: /Post review/ }));

    await waitFor(() =>
      expect(bridge.$fn('github.submitReview')).toHaveBeenCalledWith({
        projectId: 'p1',
        repo: 'acme/app',
        number: 21,
        commitId: 'abc1234',
        event: 'REQUEST_CHANGES',
        summary: 'Two things.',
        findings: [
          {
            id: 'f1',
            path: 'src/login.ts',
            line: 12,
            severity: 'major',
            title: 'Password is logged',
            body: 'The password goes to the console. Drop the log line.',
          },
          {
            id: 'f2',
            path: 'src/login.ts',
            line: 90,
            severity: 'minor',
            title: 'Far away',
            body: 'The password goes to the console. Drop the log line.',
          },
        ],
      }),
    );
    await waitFor(() =>
      expect(useReviewRequestsStore.getState().drafts[KEY]).toMatchObject({
        phase: 'posted',
        postedUrl: 'https://github.com/r/1',
      }),
    );
    expect(toast.success).toHaveBeenCalled();
  });

  it('previews exactly what goes to GitHub', async () => {
    const { user } = renderBar();
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = await screen.findByRole('dialog', { name: 'Review preview' });
    expect(within(preview).getByText('Two things.')).toBeInTheDocument();
    expect(within(preview).getByText('src/login.ts:12')).toBeInTheDocument();
    expect(within(preview).getByText('Also noticed')).toBeInTheDocument();
    expect(within(preview).queryByText(/Not real/)).not.toBeInTheDocument();
  });

  it('notes the findings still undecided, which stay out', () => {
    seed({ decisions: { f1: 'valid', f2: 'pending', f3: 'pending' } });
    renderBar();
    expect(screen.getByText('2 undecided left out')).toBeInTheDocument();
  });

  it('needs something to say unless it approves', async () => {
    seed({ summary: ' ', decisions: { f1: 'dismissed', f2: 'dismissed', f3: 'dismissed' } });
    const { user } = renderBar();
    expect(screen.getByRole('button', { name: /Post review/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('button', { name: /Post review/ })).toBeEnabled();
  });

  it('shows GitHub refusing the review', async () => {
    const { user } = renderBar({ ok: false, error: 'Can not approve your own pull request' });
    await user.click(screen.getByRole('button', { name: /Post review/ }));
    expect(await screen.findByText('Can not approve your own pull request')).toBeInTheDocument();
    expect(useReviewRequestsStore.getState().drafts[KEY].phase).toBe('ready');
  });

  it('says so when the line comments had to go in the text', async () => {
    const { user } = renderBar({
      ok: true,
      url: 'https://github.com/r/2',
      inlineComments: 0,
      folded: true,
    });
    await user.click(screen.getByRole('button', { name: /Post review/ }));
    await waitFor(() =>
      expect(useReviewRequestsStore.getState().drafts[KEY]).toMatchObject({ folded: true }),
    );
  });
});
