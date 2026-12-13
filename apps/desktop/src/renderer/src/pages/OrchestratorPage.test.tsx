import type { AgentTeam } from '@runova/core';
import type { OrchestratorRunView } from '@shared/orchestratorTypes';
import { act, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from '@/components/layout/Sidebar';
import {
  assigned,
  entry,
  MIN,
  opus,
  record,
  session,
  sonnet,
  T0,
  view,
} from '@/components/orchestrator/testing/fixtures';
import { board, card } from '@/components/relay/testing/fixtures';
import { useConfirmStore } from '@/stores/confirmStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { renderWithProviders } from '../../../test/renderer/renderWithProviders';
import OrchestratorPage from './OrchestratorPage';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const project = { id: 'p1', name: 'Shop', folderPath: 'E:/work/shop', cliId: 'claude-code' };

const log = [
  entry(0, { kind: 'assignment', actor: opus, summary: 'T001: Sonnet writes and builds it.' }),
  entry(1, { actor: sonnet, stage: 'tests', result: 'started', summary: 'Started on the tests.' }),
  entry(2, {
    kind: 'question',
    actor: sonnet,
    questionId: 'Q1',
    summary: 'Which port?',
    detail: 'Which port?',
  }),
  entry(3, { kind: 'answer', actor: opus, questionId: 'Q1', summary: '8080', detail: '8080' }),
  entry(4, { actor: sonnet, stage: 'tests', result: 'resumed', summary: 'Went on with T001.' }),
  entry(6, {
    actor: sonnet,
    stage: 'tests',
    result: 'finished',
    summary: 'Wrote three tests.',
    detail: 'Two for the total, one for an empty cart.',
  }),
  entry(7, { kind: 'test', stage: 'tests', result: 'failed', summary: 'Saw them fail.' }),
];

function renderPage(route: string, runs: OrchestratorRunView[], extra: object = {}) {
  return renderWithProviders(<OrchestratorPage />, {
    route,
    bridge: {
      'projects.list': [project],
      'orchestrator.runs': runs,
      'orchestrator.activity': { entries: [...log].reverse(), next: null },
      'orchestrator.feed': [],
      ...extra,
    },
  });
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  useWorkspaceStore.setState({ workspaces: {}, railProjectIds: [], activeProjectId: null });
});

describe('the list of runs', () => {
  it('invites to start when there is none yet', async () => {
    renderPage('/orchestrator', []);
    expect(await screen.findByText('Put a team on it')).toBeInTheDocument();
  });

  it('shows what runs now with what waits for the user, and the runs before it', async () => {
    const { user } = renderPage('/orchestrator', [view({ phase: 'approval' })], {
      'orchestrator.history': [record(), record({ id: 'run1' })],
    });
    const live = await screen.findByRole('article', { name: 'Build the shop' });
    expect(within(live).getByText(/1 thing waits for you/)).toBeInTheDocument();
    expect(within(live).getByText(/Shop · Opus and 2 agents/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Add the checkout/ }));
    expect(await screen.findByRole('heading', { name: 'Add the checkout' })).toBeInTheDocument();
  });

  it('says so when a run is no longer there', async () => {
    renderPage('/orchestrator?run=gone', []);
    expect(await screen.findByText('That run is gone')).toBeInTheDocument();
  });

  it('offers to try again when the runs can not be read', async () => {
    renderPage('/orchestrator', [], {
      'orchestrator.history': () => Promise.reject(new Error('no')),
    });
    expect(await screen.findByText('The runs could not be read.')).toBeInTheDocument();
  });
});

describe('a run', () => {
  it('asks for the plan to be approved, and takes a wish for a change', async () => {
    const { user, bridge } = renderPage('/orchestrator?run=run1', [
      view({ phase: 'approval', parallel: { max: 2, why: 'They share no files.' } }),
    ]);
    const inbox = await screen.findByRole('region', { name: 'Waiting for you' });
    expect(within(inbox).getByText('Up to 2 tasks run side by side.')).toBeInTheDocument();
    expect(within(inbox).getByText('T001 touches its own files.')).toBeInTheDocument();
    await user.click(within(inbox).getByRole('button', { name: 'Approve plan' }));
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'planApproved',
    });
    await user.click(within(inbox).getByRole('button', { name: 'Ask for changes' }));
    await user.type(within(inbox).getByLabelText('What should change'), 'T002 last');
    await user.click(within(inbox).getByRole('button', { name: 'Send to Opus' }));
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'planRejected',
      note: 'T002 last',
    });
  });

  it('answers a question with one of its options or in words', async () => {
    const question = {
      id: 'Q2',
      taskId: 'T001',
      from: 'builder#1',
      fromName: 'Sonnet 1',
      to: 'user' as const,
      text: 'Euros or dollars?',
      options: ['Euros', 'Dollars'],
      why: 'Only you know your customers.',
      askedAt: T0,
      answer: null,
      seen: false,
    };
    const { user, bridge } = renderPage('/orchestrator?run=run1', [
      view({ questions: [question] }),
    ]);
    expect(await screen.findByText('Sonnet 1 asks about T001')).toBeInTheDocument();
    expect(screen.getByText(/Only you know your customers/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Euros' }));
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'userAnswered',
      questionId: 'Q2',
      text: 'Euros',
    });
    await user.type(screen.getByLabelText('Answer Sonnet 1'), 'Both{Enter}');
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'userAnswered',
      questionId: 'Q2',
      text: 'Both',
    });
  });

  it('draws the score, opens a task from it and tells its story', async () => {
    const { user } = renderPage('/orchestrator?run=run1', [
      view({
        tasks: [assigned('T001', { stage: 'tests', session: session() }), assigned('T002')],
      }),
    ]);
    const score = await screen.findByRole('region', { name: 'Who worked on what, and when' });
    const team = within(score).getByRole('list', { name: 'The team' });
    expect(within(team).getByText('Writing tests for T001')).toBeInTheDocument();
    expect(within(team).getAllByRole('listitem')).toHaveLength(3);

    const [bar] = within(score).getAllByRole('button', { name: /Sonnet 1, tests T001/ });
    await user.click(bar as HTMLElement);
    const tasks = screen.getByRole('list', { name: 'Tasks' });
    expect(within(tasks).getByText('Planned by')).toBeInTheDocument();
    expect(within(tasks).getByText('Opus answered:')).toBeInTheDocument();
    expect(within(tasks).getAllByText(/Claude Code, Sonnet/).length).toBeGreaterThan(0);
  });

  it('lets the user change an answer the head gave, as long as the team is at work', async () => {
    const tasks = [assigned('T001', { stage: 'build', session: session() })];
    const first = renderPage('/orchestrator?run=run1', [view({ tasks })]);
    const { user } = first;
    const row = await screen.findByRole('list', { name: 'Tasks' });
    await user.click(within(row).getByRole('button', { name: /T001/ }));
    await user.click(within(row).getByRole('button', { name: 'Change this answer' }));
    const box = within(row).getByLabelText('New answer');
    expect(within(row).getByRole('button', { name: 'Send' })).toBeDisabled();
    await user.type(box, 'Refuse it with a 409');
    await user.click(within(row).getByRole('button', { name: 'Send' }));
    expect(first.bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'userAnswered',
      questionId: 'Q1',
      text: 'Refuse it with a 409',
    });
    expect(within(row).queryByLabelText('New answer')).not.toBeInTheDocument();
    first.unmount();

    renderPage('/orchestrator?run=run1', [view({ tasks, phase: 'stopped', endedAt: T0 + MIN })]);
    const over = await screen.findByRole('list', { name: 'Tasks' });
    await user.click(within(over).getByRole('button', { name: /T001/ }));
    expect(within(over).getByText('Opus answered:')).toBeInTheDocument();
    expect(within(over).queryByRole('button', { name: 'Change this answer' })).toBeNull();
  });

  it('keeps up with what main sends', async () => {
    const { bridge } = renderPage('/orchestrator?run=run1', [view()]);
    await screen.findByRole('heading', { name: 'Build the shop' });
    act(() => {
      bridge.$emit('orchestrator.onRun', view({ phase: 'complete', endedAt: T0 + 9 * MIN }));
      bridge.$emit(
        'orchestrator.onActivity',
        entry(9, { kind: 'landing', summary: 'Landed the work on main.', taskId: null }),
      );
    });
    expect(await screen.findByText('Finished')).toBeInTheDocument();
  });

  it('sends a message to the head with Enter', async () => {
    const { user, bridge } = renderPage('/orchestrator?run=run1', [view()]);
    const box = await screen.findByLabelText('Message to Opus');
    await user.type(box, 'Skip the docs{Enter}');
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'userMessage',
      text: 'Skip the docs',
    });
    expect(box).toHaveValue('');
  });

  it('filters and searches the log, and unfolds an entry', async () => {
    const { user } = renderPage('/orchestrator?run=old1', [], {
      'orchestrator.history': [record()],
    });
    const list = await screen.findByRole('list', { name: 'Log of this run' });
    expect(within(list).getByText('Went on with T001.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Questions' }));
    expect(screen.queryByText('Went on with T001.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByLabelText('Search this run'), 'empty cart');
    const found = screen.getByRole('button', { name: /Wrote three tests/ });
    await user.click(found);
    expect(screen.getByText(/one for an empty cart/)).toBeInTheDocument();
  });

  it('goes on without tests when they were red before the work', async () => {
    const { user, bridge } = renderPage('/orchestrator?run=run1', [
      view({ paused: { reason: 'baseline-failed', detail: 'They already fail.', at: T0 } }),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Go on without checking tests' }));
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'resume',
      withoutTests: true,
    });
  });

  it('says why it stopped once, with one way to go on', async () => {
    const detail = 'Runova was closed while the team was working. Resume to go on.';
    renderPage('/orchestrator?run=run1', [view({ paused: { reason: 'restart', detail, at: T0 } })]);
    const inbox = await screen.findByRole('region', { name: 'Waiting for you' });
    expect(within(inbox).getByText(/Runova was closed/)).toBeInTheDocument();
    expect(within(inbox).getByText(/Nothing is lost/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Resume' })).toHaveLength(1);
  });

  it('lets the user look at an agent that never started, and start it again', async () => {
    const waiting = session({ exact: true, started: false, phase: 'needs-you' });
    const { user, bridge } = renderPage('/orchestrator?run=run1', [
      view({ tasks: [assigned('T001', { stage: 'tests', session: waiting })] }),
    ]);
    const inbox = await screen.findByRole('region', { name: 'Waiting for you' });
    expect(within(inbox).getByText(/Sonnet 1 has not started/)).toBeInTheDocument();
    expect(within(inbox).getByRole('button', { name: 'Open terminal' })).toBeInTheDocument();
    await user.click(within(inbox).getByRole('button', { name: 'Start again' }));
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', {
      type: 'userRetried',
      taskId: 'T001',
      note: '',
    });
  });

  it('can be resumed from the top when the user paused it', async () => {
    const { user, bridge } = renderPage('/orchestrator?run=run1', [
      view({ paused: { reason: 'user', detail: 'You paused the run.', at: T0 } }),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Resume' }));
    expect(bridge.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', { type: 'resume' });
  });

  it('asks before it throws unfinished work away', async () => {
    const { user, bridge } = renderPage('/orchestrator?run=run1', [
      view({ phase: 'stopped', endedAt: T0 + MIN }, ['T001']),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Throw away' }));
    const pending = useConfirmStore.getState();
    expect(JSON.stringify(pending)).toContain('Throw away the unfinished work?');
    expect(() => bridge.$fn('orchestrator.discard')).toThrow();
  });
});

it('counts what waits for the user on the menu entry, and follows changes', async () => {
  const { bridge } = renderWithProviders(<Sidebar />, {
    bridge: {
      'appNotifications.unreadCount': 0,
      'app.getVersion': '1.0.0',
      'orchestrator.runs': [view({ phase: 'approval' })],
    },
  });
  const link = await screen.findByRole('link', { name: /Orchestrator/ });
  await waitFor(() => expect(link).toHaveTextContent('1 waiting for you'));
  act(() => bridge.$emit('orchestrator.onRun', view()));
  await waitFor(() => expect(link.textContent).toBe('Orchestrator'));
});

describe('teams', () => {
  it('makes a ready-made team the user’s own, and saves what they change', async () => {
    let saved: AgentTeam | null = null;
    const { user } = renderPage('/orchestrator?tab=teams', [], {
      'orchestrator.saveTeam': async (team: AgentTeam) => {
        saved = team;
        return [team];
      },
    });
    const preset = await screen.findByRole('article', { name: 'Opus leads, Sonnet builds' });
    await user.click(within(preset).getByRole('button', { name: 'Make it yours' }));
    const agent = screen.getByRole('listitem', { name: 'Sonnet' });
    await user.click(within(agent).getByRole('button', { name: 'One more Sonnet' }));
    await user.click(within(agent).getByRole('button', { name: 'Reviews' }));
    await user.click(screen.getByRole('button', { name: 'Add an agent' }));
    await user.click(screen.getByRole('button', { name: 'Save team' }));
    await waitFor(() => expect(saved).not.toBeNull());
    const team = saved as unknown as AgentTeam;
    expect(team.id).toMatch(/^team-/);
    expect(team.members[0]).toMatchObject({ copies: 3, duties: ['tests', 'build', 'review'] });
    expect(team.members).toHaveLength(2);
    expect(await screen.findByRole('region', { name: 'Your teams' })).toBeInTheDocument();
  });

  it('says what is missing before it saves', async () => {
    const { user, bridge } = renderPage('/orchestrator?tab=teams', []);
    await user.click(await screen.findByRole('button', { name: 'Build your own team' }));
    await user.click(screen.getByRole('button', { name: 'Save team' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give the team a name.');
    expect(() => bridge.$fn('orchestrator.saveTeam')).toThrow();
  });
});

describe('starting a team', () => {
  const settings = {
    teamId: null,
    worktrees: true,
    options: {
      maxParallel: 3,
      headDecidesParallel: true,
      approvePlan: true,
      testFirst: true,
      testCommand: null,
      setupCommand: null,
      maxReviewRounds: 3,
      maxSessionsPerTask: 6,
      tokenLimit: null,
      autoLand: false,
      closeFinishedTabs: true,
    },
    commandsChosen: false,
  };
  const setup = {
    'orchestrator.settings': settings,
    'orchestrator.saveSettings': settings,
    'orchestrator.prepare': {
      worktreesBlocker: null,
      branch: 'main',
      uncommitted: ['src/a.ts'],
      claudeTrusts: true,
      commands: { test: 'pnpm test', setup: 'pnpm install' },
    },
    'relay.board': board({
      tasks: [
        card('T001', { status: 'done' }),
        card('T002'),
        card('T003', { depends: ['T002'] }),
        card('T004'),
      ],
    }),
  };

  it('says beforehand that Claude Code will ask about a project it does not know', async () => {
    const prepare = setup['orchestrator.prepare'];
    const first = renderPage('/orchestrator', [], {
      ...setup,
      'orchestrator.prepare': { ...prepare, claudeTrusts: false },
    });
    await first.user.click((await screen.findAllByRole('button', { name: 'Start a team' }))[0]!);
    expect(await screen.findByText(/Claude Code has not been told to trust/)).toBeInTheDocument();
    first.unmount();

    const second = renderPage('/orchestrator', [], setup);
    await second.user.click((await screen.findAllByRole('button', { name: 'Start a team' }))[0]!);
    await screen.findByLabelText('Test command');
    expect(screen.queryByText(/Claude Code has not been told to trust/)).toBeNull();
  });

  it('starts from a goal, with the commands it found and one switch for working in parallel', async () => {
    const { user, bridge } = renderPage('/orchestrator', [], {
      ...setup,
      'orchestrator.start': { ok: true, run: view() },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Start a team' }))[0]!);
    const dialog = await screen.findByRole('dialog');
    const goal = await within(dialog).findByLabelText('Goal');
    expect(within(dialog).getByLabelText('Test command')).toHaveValue('pnpm test');
    expect(within(dialog).getByText(/1 changed file/)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Start team' });
    expect(go).toBeDisabled();
    await user.type(goal, 'Let people pay');
    await user.click(
      within(dialog).getByRole('switch', { name: 'Let the head decide what runs in parallel' }),
    );
    await user.click(go);
    await waitFor(() =>
      expect(bridge.$fn('orchestrator.start')).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'p1',
          goal: 'Let people pay',
          worktrees: true,
          options: expect.objectContaining({
            headDecidesParallel: false,
            testCommand: 'pnpm test',
            setupCommand: 'pnpm install',
          }),
        }),
      ),
    );
    expect(await screen.findByRole('heading', { name: 'Build the shop' })).toBeInTheDocument();
  });

  it('takes tasks from the board, together with what they need', async () => {
    const { user, bridge } = renderPage('/orchestrator', [], {
      ...setup,
      'orchestrator.start': { ok: false, error: 'A relay is running on this project.' },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Start a team' }))[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: /Take tasks/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Pick none' }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^T003/ }));
    expect(within(dialog).getByText('2 of 3 open tasks picked')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: /^T002/ }));
    expect(within(dialog).getByText('needs T002')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start team' })).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /^T002/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Start team' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(bridge.$fn('orchestrator.start')).toHaveBeenCalledWith(
      expect.objectContaining({ taskIds: ['T003', 'T002'] }),
    );
    // The choices are still there to try again with.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

it('finds things in the history of every team, and opens the run they belong to', async () => {
  const { user, bridge } = renderPage('/orchestrator?tab=history', [view()], {
    'orchestrator.people': [{ name: 'Sonnet 1', kind: 'agent', entries: 4 }],
  });
  const list = await screen.findByRole('list', { name: 'History' });
  expect(within(list).getAllByText('Shop').length).toBeGreaterThan(0);
  await user.type(screen.getByLabelText('Search the history'), '100%');
  await waitFor(() =>
    expect(bridge.$fn('orchestrator.activity')).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: '100%', before: null }),
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Reviews' }));
  await waitFor(() =>
    expect(bridge.$fn('orchestrator.activity')).toHaveBeenLastCalledWith(
      expect.objectContaining({ kinds: ['review'] }),
    ),
  );
  await user.click(
    within(await screen.findByRole('list', { name: 'History' })).getAllByRole('button', {
      name: 'Show run',
    })[0]!,
  );
  expect(await screen.findByRole('heading', { name: 'Build the shop' })).toBeInTheDocument();
});
