import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfirm, useConfirmStore } from '@/stores/confirmStore';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { IssuesTab } from './IssuesTab';
import { issueItem, ok, project } from './testing/fixtures';

/**
 * Issues in the GitHub view: the list by state and search, filing a new one, and closing or
 * reopening one without leaving the app.
 */

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

const list = vi.fn();
const createIssue = vi.fn();
const setIssueState = vi.fn();
const openExternal = vi.fn();

function renderTab() {
  return renderWithProviders(<IssuesTab project={project} />, {
    bridge: {
      'github.issues': list,
      'github.createIssue': createIssue,
      'github.setIssueState': setIssueState,
      'shell.openExternal': openExternal,
    },
  });
}

async function acceptConfirm(): Promise<void> {
  await waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
  expect(useConfirmStore.getState().title).toBe('Close issue #30?');
  resolveConfirm(true);
}

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(
    ok([
      issueItem(),
      issueItem({
        number: 31,
        title: 'Dark mode flicker',
        url: 'https://github.com/acme/app/issues/31',
        labels: [{ name: 'odd', color: 'not-a-colour' }],
        assignees: [],
        author: null,
      }),
    ]),
  );
  createIssue.mockResolvedValue({
    ok: true,
    number: 32,
    url: 'https://github.com/acme/app/issues/32',
  });
  setIssueState.mockResolvedValue({ ok: true, number: 30, url: 'u' });
});

describe('IssuesTab', () => {
  it('lists open issues with labels, comments and who is on them', async () => {
    renderTab();
    const rows = await screen.findByRole('list', { name: 'Issues' });
    const crash = within(rows).getByText('Crash on start').closest('li') as HTMLElement;
    expect(within(crash).getByText('bug')).toBeInTheDocument();
    expect(within(crash).getByText(/#30/)).toBeInTheDocument();
    expect(within(crash).getByText(/lin/)).toBeInTheDocument();
    expect(within(crash).getByLabelText('2 comments')).toBeInTheDocument();
    expect(within(crash).getByLabelText('Assigned to ada')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith({ projectId: 'p1', state: 'open', search: '' });
  });

  it('only tints a label with a colour GitHub could have sent', async () => {
    renderTab();
    const rows = await screen.findByRole('list', { name: 'Issues' });
    const odd = within(rows).getByText('odd').parentElement as HTMLElement;
    expect(odd.innerHTML).not.toContain('not-a-colour');
    const bug = within(rows).getByText('bug').parentElement as HTMLElement;
    expect(bug.innerHTML).toContain('rgb(215, 58, 74)');
  });

  it('opens an issue on GitHub', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: /#30 Crash on start/ }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/app/issues/30');
  });

  it('reads the closed ones on demand', async () => {
    const { user } = renderTab();
    await user.click(screen.getByRole('button', { name: 'Closed' }));
    await waitFor(() =>
      expect(list).toHaveBeenCalledWith({ projectId: 'p1', state: 'closed', search: '' }),
    );
  });

  it('files a new issue and shows it in the list', async () => {
    const { user } = renderTab();
    await screen.findByRole('list', { name: 'Issues' });
    await user.click(screen.getByRole('button', { name: 'New issue' }));
    const form = screen.getByRole('form', { name: 'New issue' });
    const submit = within(form).getByRole('button', { name: 'Create issue' });
    expect(submit).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: 'Title' }), 'Login loops');
    await user.type(within(form).getByRole('textbox', { name: /Description/ }), 'Steps here');
    await user.click(submit);

    await waitFor(() =>
      expect(createIssue).toHaveBeenCalledWith({
        projectId: 'p1',
        title: 'Login loops',
        body: 'Steps here',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('Issue #32 filed.', expect.anything());
    await waitFor(() => expect(screen.queryByRole('form', { name: 'New issue' })).toBeNull());
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('keeps what was typed when filing fails', async () => {
    createIssue.mockResolvedValue({ ok: false, error: 'HTTP 410: Issues are disabled' });
    const { user } = renderTab();
    await screen.findByRole('list', { name: 'Issues' });
    await user.click(screen.getByRole('button', { name: 'New issue' }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Login loops');
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByText('HTTP 410: Issues are disabled')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Login loops');
  });

  it('closes an issue after asking', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: 'Close issue #30' }));
    await acceptConfirm();
    await waitFor(() =>
      expect(setIssueState).toHaveBeenCalledWith({ projectId: 'p1', number: 30, state: 'closed' }),
    );
  });

  it('reopens a closed issue straight away', async () => {
    list.mockResolvedValue(ok([issueItem({ state: 'CLOSED' })]));
    const { user } = renderTab();
    await user.click(screen.getByRole('button', { name: 'Closed' }));
    await user.click(await screen.findByRole('button', { name: 'Reopen issue #30' }));
    await waitFor(() =>
      expect(setIssueState).toHaveBeenCalledWith({ projectId: 'p1', number: 30, state: 'open' }),
    );
  });

  it('says when there are no open issues', async () => {
    list.mockResolvedValue(ok([]));
    renderTab();
    expect(await screen.findByText('No open issues')).toBeInTheDocument();
  });
});
