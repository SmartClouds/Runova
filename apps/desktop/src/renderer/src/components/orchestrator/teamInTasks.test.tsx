import type { OrchestratorRunView } from '@shared/orchestratorTypes';
import type { RelayBoard } from '@shared/relayTypes';
import { act, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RelayBoardHost } from '@/components/relay/RelayBoard';
import { RelayTrack } from '@/components/relay/RelayTrack';
import { RunRelayButton } from '@/components/relay/RunRelayButton';
import { board, card } from '@/components/relay/testing/fixtures';
import { useRelayBoardStore } from '@/stores/relayBoardStore';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { TeamStatusSegment } from './TeamStatusSegment';
import { assigned, entry, MIN, opus, session, sonnet, T0, view } from './testing/fixtures';

/** Teams in the Tasks section (E151): starting one, seeing who has which task, and its history. */

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const project = { id: 'p1', name: 'Shop', folderPath: 'E:/shop', cliId: 'claude-code' };
const tasks = [
  card('T001', { status: 'in-progress' }),
  card('T002', { status: 'in-progress' }),
  card('T003'),
];

const working = (patch = {}): OrchestratorRunView =>
  view({
    tasks: [
      assigned('T001', { stage: 'build', session: session() }),
      assigned('T002', {
        stage: 'review',
        job: { id: 'j1', kind: 'review', seatId: 'head', startedAt: T0 },
      }),
    ],
    ...patch,
  });

function Where(): React.JSX.Element {
  const { pathname, search } = useLocation();
  return <output aria-label="where">{pathname + search}</output>;
}

const bridge = (runs: OrchestratorRunView[], extra: Record<string, unknown> = {}) => ({
  'projects.list': [project],
  'relay.board': board({ tasks }),
  'orchestrator.runs': runs,
  ...extra,
});

const track = (runs: OrchestratorRunView[], extra: Record<string, unknown> = {}) =>
  renderWithProviders(
    <>
      <RelayTrack project={project as never} />
      <Where />
    </>,
    { bridge: bridge(runs, extra) },
  );

beforeEach(() => {
  useRelayBoardStore.setState({ projectId: null, focusTaskId: null, view: 'board' });
});

const settings = { teamId: null, worktrees: true, options: {}, commandsChosen: false };
const starting = {
  'orchestrator.settings': settings,
  'orchestrator.saveSettings': settings,
  'orchestrator.prepare': {
    worktreesBlocker: null,
    branch: 'main',
    uncommitted: [],
    commands: { test: 'pnpm test', setup: null },
  },
};

describe('starting a team from the tasks', () => {
  it('offers it next to the relay, with every open task picked', async () => {
    const open: RelayBoard = board({ tasks });
    const { user, bridge: api } = renderWithProviders(<RunRelayButton board={open} />, {
      bridge: bridge([], { ...starting, 'orchestrator.start': { ok: true, run: working() } }),
    });
    await user.click(screen.getByRole('button', { name: 'More ways to run' }));
    await user.click(await screen.findByRole('menuitem', { name: /Run with a team/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Start a team' });
    expect(await within(dialog).findByText('3 of 3 open tasks picked')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('switch', { name: 'Let the head decide what runs in parallel' }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Start team' }));
    await waitFor(() =>
      expect(api.$fn('orchestrator.start')).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'p1', taskIds: ['T001', 'T002', 'T003'] }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('gives one task to a team from its menu', async () => {
    const { user } = track([], starting);
    await user.click(await screen.findByRole('button', { name: 'More for T003' }));
    await user.click(await screen.findByRole('menuitem', { name: /Give to a team/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Start a team' });
    expect(await within(dialog).findByText('1 of 3 open tasks picked')).toBeInTheDocument();
  });
});

describe('a team at work', () => {
  it('takes the place of the run button, and leads to the run', async () => {
    const { user, bridge: api } = track([working()]);
    const strip = await screen.findByRole('region', { name: 'Team at work' });
    expect(within(strip).getByText('Working')).toBeInTheDocument();
    expect(within(strip).getByText(/0 of 2 tasks done/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run relay' })).toBeNull();
    await user.click(within(strip).getByRole('button', { name: 'Pause the team' }));
    expect(api.$fn('orchestrator.act')).toHaveBeenLastCalledWith('run1', { type: 'pause' });
    await user.click(within(strip).getByRole('button', { name: 'Open the run' }));
    expect(screen.getByLabelText('where')).toHaveTextContent('/orchestrator?run=run1');
  });

  it('says what waits for the user', async () => {
    track([working({ phase: 'approval' })]);
    const strip = await screen.findByRole('region', { name: 'Team at work' });
    expect(within(strip).getByText('1 thing waits for you')).toBeInTheDocument();
  });

  it('gives the run button back once the team is done', async () => {
    const { bridge: api } = track([working()]);
    await screen.findByRole('region', { name: 'Team at work' });
    act(() => api.$emit('orchestrator.onRun', working({ phase: 'complete', endedAt: T0 + MIN })));
    expect(await screen.findByRole('button', { name: 'Run relay' })).toBeInTheDocument();
  });

  it('leaves another project alone', async () => {
    track([working({ projectId: 'p2' })]);
    expect(await screen.findByRole('button', { name: 'Run relay' })).toBeInTheDocument();
  });

  it('says on each station who has the task and what they do', async () => {
    track([working()]);
    const first = await screen.findByRole('listitem', { name: /^T001 .*Sonnet 1, Building/ });
    expect(within(first).getByText('Sonnet 1')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /^T002 .*Opus, In review/ })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /^T003 .*Not in a relay/ })).toBeInTheDocument();
  });

  it('shows the agent and the stages on the card, in place of the relay choice', async () => {
    useRelayBoardStore.getState().open('p1');
    renderWithProviders(<RelayBoardHost />, { bridge: bridge([working()]) });
    const first = await screen.findByRole('article', { name: 'T001 Task T001' });
    expect(await within(first).findByText('Sonnet 1')).toBeInTheDocument();
    expect(within(first).getByRole('img', { name: 'Tests done, Build under way' })).toBeVisible();
    expect(within(first).queryByTestId('card-run-choice')).toBeNull();
    const other = screen.getByRole('article', { name: 'T003 Task T003' });
    expect(within(other).getByTestId('card-run-choice')).toBeInTheDocument();
  });
});

describe('the history of a task', () => {
  const detail = {
    task: {
      id: 'T001',
      file: 'T001.md',
      body: '## Goal\nPay.',
      title: 'Task T001',
      status: 'in-progress',
    },
    handoff: null,
    legs: [],
  };
  const entries = [
    entry(0, { kind: 'assignment', actor: opus, summary: 'Sonnet builds T001.' }),
    entry(1, { actor: sonnet, stage: 'build', result: 'started', summary: 'Started on T001.' }),
  ];
  const empty = {
    plannedBy: null,
    testsBy: [],
    builtBy: [],
    reviews: [],
    questions: [],
    decisions: [],
    mergedAt: null,
  };

  it('tells who planned and built it, and takes in what happens meanwhile', async () => {
    let answer: unknown = {
      story: { ...empty, plannedBy: { name: 'Opus', kind: 'head', pick: 'Claude Code' } },
      entries,
    };
    useRelayBoardStore.getState().open('p1', 'T001');
    const { user, bridge: api } = renderWithProviders(<RelayBoardHost />, {
      bridge: bridge([], {
        'relay.task': detail,
        'orchestrator.taskHistory': async () => answer,
      }),
    });
    const aside = await screen.findByRole('complementary', { name: 'T001 details' });
    await user.click(within(aside).getByRole('button', { name: 'History' }));
    expect(await within(aside).findByText('Planned by')).toBeInTheDocument();
    expect(within(aside).getByText('Started on T001.')).toBeInTheDocument();
    expect(api.$fn('orchestrator.taskHistory')).toHaveBeenCalledWith('p1', 'T001');

    const merged = entry(5, { kind: 'merge', result: 'done', summary: 'Merged T001.' });
    answer = { story: { ...empty, mergedAt: merged.at }, entries: [...entries, merged] };
    act(() => api.$emit('orchestrator.onActivity', merged));
    expect(await within(aside).findByText('Merged T001.')).toBeInTheDocument();
  });

  it('says so when no team has touched the task', async () => {
    useRelayBoardStore.getState().open('p1', 'T001');
    const { user } = renderWithProviders(<RelayBoardHost />, {
      bridge: bridge([], {
        'relay.task': detail,
        'orchestrator.taskHistory': { story: empty, entries: [] },
      }),
    });
    const aside = await screen.findByRole('complementary', { name: 'T001 details' });
    await user.click(within(aside).getByRole('button', { name: 'History' }));
    expect(await within(aside).findByText(/No team has worked on this task/)).toBeInTheDocument();
  });
});

describe('the status bar', () => {
  const bar = (runs: OrchestratorRunView[]) =>
    renderWithProviders(
      <>
        <TeamStatusSegment />
        <Where />
      </>,
      { bridge: { 'orchestrator.runs': runs } },
    );

  it('shows a live team, puts the one that waits first, and leads to it', async () => {
    const { user } = bar([
      working(),
      view({ id: 'run2', title: 'Fix the cart', phase: 'approval' }),
    ]);
    const segment = await screen.findByRole('button', { name: /Fix the cart/ });
    expect(segment).toHaveAccessibleName(/1 thing waits for you/);
    expect(segment).toHaveTextContent('+1');
    await user.click(segment);
    expect(screen.getByLabelText('where')).toHaveTextContent('/orchestrator?run=run2');
  });

  it('is not there without a live team', async () => {
    const { bridge: api } = bar([view({ phase: 'complete', endedAt: T0 })]);
    await waitFor(() => expect(api.$fn('orchestrator.runs')).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
  });
});
