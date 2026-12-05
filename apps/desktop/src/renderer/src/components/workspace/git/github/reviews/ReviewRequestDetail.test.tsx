import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrReviewSetupStore } from '@/stores/prReviewSetupStore';
import { reviewKey, useReviewRequestsStore } from '@/stores/reviewRequestsStore';
import { renderWithProviders } from '../../../../../../../test/renderer/renderWithProviders';
import { finding, ok, project, reviewItem, reviewPr } from '../testing/fixtures';
import { ReviewRequestDetail } from './ReviewRequestDetail';

/**
 * One review request beside the list: what the pull request is, and the AI review from the first
 * click to the findings the user triages.
 */

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

const INSTALLED = [
  { id: 'claude-code', installed: true },
  { id: 'codex-cli', installed: true },
];
const KEY = reviewKey('acme/app', 21);

function renderDetail(bridge: Record<string, unknown> = {}) {
  return renderWithProviders(<ReviewRequestDetail project={project} item={reviewItem()} />, {
    bridge: {
      'github.reviewPullRequest': ok(reviewPr()),
      'cli.detectAll': INSTALLED,
      'shell.openExternal': vi.fn(),
      ...bridge,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useReviewRequestsStore.setState({ drafts: {} });
  usePrReviewSetupStore.setState({
    cliId: null,
    model: undefined,
    effort: undefined,
    mode: 'here',
  });
});

describe('ReviewRequestDetail', () => {
  it('shows the pull request: author, branches, size, checks and description', async () => {
    renderDetail();
    const pane = screen.getByRole('region', { name: 'Add the login page' });
    expect(within(pane).getByText('acme/app#21')).toBeInTheDocument();
    expect(await within(pane).findByText('2 files')).toBeInTheDocument();
    expect(within(pane).getByText('3 commits')).toBeInTheDocument();
    expect(within(pane).getByText('Checks passing')).toBeInTheDocument();
    expect(within(pane).getByText('login', { selector: 'strong' })).toBeInTheDocument();
  });

  it('lists the changed files on demand', async () => {
    const { user } = renderDetail();
    await user.click(await screen.findByRole('button', { name: /Files changed/ }));
    expect(screen.getByText('src/login.css')).toBeInTheDocument();
  });

  it('opens the pull request on GitHub', async () => {
    const { user, bridge } = renderDetail();
    await user.click(screen.getByRole('button', { name: 'Open #21 on GitHub' }));
    expect(bridge.$fn('shell.openExternal')).toHaveBeenCalledWith(
      'https://github.com/acme/app/pull/21',
    );
  });

  it('walks the setup, then reviews in the background and shows the findings', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { user, bridge } = renderDetail({
      'pullRequests.requestedReview': vi.fn(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Review with AI' }));
    const dialog = await screen.findByRole('dialog', { name: /Review #21 with AI/ });
    await user.click(await within(dialog).findByRole('radio', { name: /Claude Code/ }));
    while (within(dialog).queryByRole('button', { name: /Continue/ })) {
      await user.click(within(dialog).getByRole('button', { name: /Continue/ }));
    }
    const prompt = within(dialog).getByRole('textbox', { name: 'Review prompt' });
    expect((prompt as HTMLTextAreaElement).value).toContain('by @sara in acme/app');
    await user.click(within(dialog).getByRole('button', { name: /Start review/ }));

    expect(bridge.$fn('pullRequests.requestedReview')).toHaveBeenCalledWith(
      'p1',
      expect.any(String),
      expect.objectContaining({
        repo: 'acme/app',
        number: 21,
        cliId: 'claude-code',
        instructions: expect.stringContaining('#21 "Add the login page"'),
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(/Claude Code.* is reading the diff/)).toBeInTheDocument();
    expect(useReviewRequestsStore.getState().drafts[KEY]?.commitId).toBe('abc1234def');

    answer({
      ok: true,
      summary: 'One real problem.',
      findings: [finding()],
      cliName: 'Claude Code',
    });
    expect(await screen.findByText('Password is logged')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Review summary' })).toHaveValue(
      'One real problem.',
    );
  });

  it('stops a running review', async () => {
    useReviewRequestsStore.setState({
      drafts: {
        [KEY]: {
          phase: 'running',
          requestId: 'r9',
          startedAt: Date.now(),
          commitId: 'abc1234',
          cliName: null,
          summary: '',
          unstructured: false,
          findings: [],
          decisions: {},
          event: 'COMMENT',
        },
      },
    });
    const { user, bridge } = renderDetail();
    await user.click(screen.getByRole('button', { name: 'Stop review' }));
    expect(bridge.$fn('pullRequests.cancelAi')).toHaveBeenCalledWith('r9');
    expect(await screen.findByRole('button', { name: 'Review with AI' })).toBeInTheDocument();
  });

  it('explains a failed review and offers to try again', async () => {
    useReviewRequestsStore.setState({
      drafts: {
        [KEY]: {
          phase: 'failed',
          requestId: null,
          startedAt: Date.now(),
          commitId: 'abc1234',
          cliName: 'Codex',
          error: 'The CLI timed out.',
          summary: '',
          unstructured: false,
          findings: [],
          decisions: {},
          event: 'COMMENT',
        },
      },
    });
    const { user } = renderDetail();
    expect(screen.getByText('The CLI timed out.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('dialog', { name: /Review #21 with AI/ })).toBeInTheDocument();
  });

  it('celebrates a posted review and links to it', async () => {
    useReviewRequestsStore.setState({
      drafts: {
        [KEY]: {
          phase: 'posted',
          requestId: null,
          startedAt: Date.now(),
          commitId: 'abc1234',
          cliName: 'Codex',
          summary: 'S',
          unstructured: false,
          findings: [finding()],
          decisions: { f1: 'valid' },
          event: 'REQUEST_CHANGES',
          postedUrl: 'https://github.com/acme/app/pull/21#pullrequestreview-1',
          inlineComments: 1,
          folded: false,
        },
      },
    });
    const { user, bridge } = renderDetail();
    expect(screen.getByText('Review posted')).toBeInTheDocument();
    expect(screen.getByText(/1 line comment/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'View on GitHub' }));
    expect(bridge.$fn('shell.openExternal')).toHaveBeenCalledWith(
      'https://github.com/acme/app/pull/21#pullrequestreview-1',
    );
    await user.click(screen.getByRole('button', { name: 'Review again' }));
    expect(useReviewRequestsStore.getState().drafts[KEY]).toBeUndefined();
  });
});
