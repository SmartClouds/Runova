import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRelayBoardStore } from '@/stores/relayBoardStore';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { RelayBoardHost } from './RelayBoard';
import { RelayPlanHost } from './RelayPlanHost';
import { CARD_DRAG_TYPE } from './RelayTaskCard';
import { board, card, leg, run } from './testing/fixtures';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const tasks = [
  card('T001', { status: 'done', epic: 'E01' }),
  card('T002', { epic: 'E01', estimate: 150_000 }),
  card('T003', { epic: 'E02' }),
  card('T004', {
    status: 'testing',
    handoff: {
      outcome: 'done',
      tests: 'failed',
      leg: 1,
      updated: null,
      missingSections: [],
      next: 'Fix the failing export test.',
    },
  }),
];

const detail = {
  task: { ...tasks[1], body: '## Goal\n\nCards move between columns.' },
  handoff: {
    taskId: 'T002',
    outcome: 'continue',
    tests: 'not-run',
    leg: 2,
    updated: null,
    sections: {
      purpose: 'Make cards draggable.',
      done: 'Column drop targets.',
      decisions: 'Native drag, no new dependency.',
      rejected: '',
      next: 'Wire Alt+Arrow.',
    },
    missingSections: ['rejected'],
    issues: [],
  },
  handoffText: '',
  legs: [
    {
      legId: 'l1',
      relayId: 'r1',
      taskId: 'T002',
      legNo: 1,
      cliId: 'claude-code',
      model: 'opus',
      effort: 'high',
      tabId: 't',
      startedAt: 0,
      endedAt: 125_000,
      outcome: 'continue',
      tests: 'not-run',
      result: 'continue',
      peakContextTokens: 158_000,
    },
  ],
};

function open(overrides: Record<string, unknown> = {}) {
  useRelayBoardStore.getState().open('p1');
  return renderWithProviders(
    <>
      <RelayBoardHost />
      <RelayPlanHost />
    </>,
    {
      bridge: {
        'relay.board': board({ tasks }),
        'projects.list': [{ id: 'p1', name: 'CuraLink', folderPath: 'E:/c' }],
        'relay.task': detail,
        ...overrides,
      },
    },
  );
}

function column(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

function fakeTransfer(id?: string) {
  const data = new Map<string, string>(id ? [[CARD_DRAG_TYPE, id]] : []);
  return {
    types: [CARD_DRAG_TYPE],
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => data.set(type, value),
    effectAllowed: 'all',
    dropEffect: 'none',
  };
}

beforeEach(() => {
  useRelayBoardStore.setState({ projectId: null, focusTaskId: null });
});

describe('RelayBoardHost', () => {
  it('shows nothing until a board is opened', () => {
    renderWithProviders(<RelayBoardHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lays the tasks out in five columns under the project name', async () => {
    open();
    const dialog = await screen.findByRole('dialog', { name: 'CuraLink' });
    expect(
      await within(dialog).findByRole('article', { name: 'T002 Task T002' }),
    ).toBeInTheDocument();
    expect(
      within(column('To do'))
        .getAllByRole('article')
        .map((el) => el.dataset.card),
    ).toEqual(['T002', 'T003']);
    expect(
      within(column('Done')).getByRole('article', { name: 'T001 Task T001' }),
    ).toBeInTheDocument();
    expect(within(column('Testing')).getByText('Fix the failing export test.')).toBeInTheDocument();
    expect(within(column('Testing')).getByLabelText('Tests fail')).toBeInTheDocument();
    expect(within(column('Blocked')).queryAllByRole('article')).toEqual([]);
  });

  it('relabels only the cards still to run after the model and effort change', async () => {
    const opus = { cliId: 'claude-code', model: 'opus', effort: 'high' };
    const changed = board({
      tasks: [
        card('T001', { status: 'done', legCount: 1, lastRun: opus }),
        card('T002', { status: 'blocked', legCount: 2, lastRun: opus }),
        card('T003'),
      ],
    });
    // Sonnet for every task now, and a per-task pick on the done one.
    changed.settings = {
      ...changed.settings,
      defaults: { cliId: 'claude-code', model: 'sonnet', effort: 'xhigh', autoSize: false },
      overrides: { T001: { model: 'haiku' } },
    };
    open({ 'relay.board': changed });
    const chip = async (name: string) =>
      within(await screen.findByRole('article', { name })).getByTestId('card-run-choice');

    expect(await chip('T001 Task T001')).toHaveTextContent(/Opus/);
    expect(await chip('T002 Task T002')).toHaveTextContent(/Opus/);
    expect(await chip('T003 Task T003')).toHaveTextContent(/Sonnet/);
    expect(await chip('T003 Task T003')).not.toHaveTextContent(/Opus/);
  });

  it('catches up with the code, from the toolbar and from an empty board', async () => {
    const { user } = open({ 'relay.board': board({ tasks: [] }) });
    await user.click(await screen.findByRole('button', { name: 'Plan the rest with AI' }));
    expect(
      await screen.findByRole('heading', { name: 'Pick up a project in progress' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Catch up' }));
    expect(
      await screen.findByRole('heading', { name: 'Pick up a project in progress' }),
    ).toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    const { user } = open();
    await screen.findByRole('dialog', { name: 'CuraLink' });
    await user.keyboard('{Escape}');
    expect(useRelayBoardStore.getState().projectId).toBeNull();
  });

  it('moves a card to the next column with Alt+Right, at once and then on disk', async () => {
    // The write stays pending, so what shows is the move made before main answers.
    const { user, bridge } = open({ 'relay.setStatus': () => new Promise(() => undefined) });
    const cardButton = within(
      await screen.findByRole('article', { name: 'T003 Task T003' }),
    ).getByRole('button');
    cardButton.focus();
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(
      within(column('In progress')).getByRole('article', { name: 'T003 Task T003' }),
    ).toBeInTheDocument();
    expect(bridge.$fn('relay.setStatus')).toHaveBeenCalledWith('p1', 'T003', 'in-progress');
  });

  it('reorders a card inside its column with Alt+Up', async () => {
    const { user, bridge } = open({ 'relay.reorder': () => new Promise(() => undefined) });
    const cardButton = within(
      await screen.findByRole('article', { name: 'T003 Task T003' }),
    ).getByRole('button');
    cardButton.focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(bridge.$fn('relay.reorder')).toHaveBeenCalledWith('p1', ['T003', 'T002']);
    expect(
      within(column('To do'))
        .getAllByRole('article')
        .map((el) => el.dataset.card),
    ).toEqual(['T003', 'T002']);
  });

  it('drops a dragged card into another column', async () => {
    const { bridge } = open();
    const dragged = await screen.findByRole('article', { name: 'T002 Task T002' });
    const transfer = fakeTransfer();
    fireEvent.dragStart(dragged, { dataTransfer: transfer });
    fireEvent.dragOver(column('Blocked'), { dataTransfer: transfer });
    fireEvent.drop(column('Blocked'), { dataTransfer: transfer });
    expect(bridge.$fn('relay.setStatus')).toHaveBeenCalledWith('p1', 'T002', 'blocked');
  });

  it('drops a card before another to set its place', async () => {
    const { bridge } = open();
    const target = await screen.findByRole('article', { name: 'T002 Task T002' });
    fireEvent.drop(target, { dataTransfer: fakeTransfer('T004') });
    await waitFor(() =>
      expect(bridge.$fn('relay.setStatus')).toHaveBeenCalledWith('p1', 'T004', 'todo'),
    );
    expect(bridge.$fn('relay.reorder')).toHaveBeenCalledWith('p1', ['T004', 'T002', 'T003']);
  });

  it('opens a card to show its baton, its sessions and its spec', async () => {
    const { user, bridge } = open();
    await user.click(
      within(await screen.findByRole('article', { name: 'T002 Task T002' })).getByRole('button'),
    );
    const sheet = await screen.findByRole('complementary', { name: 'T002 details' });
    const baton = await within(sheet).findByRole('region', { name: 'Baton' });
    expect(within(baton).getByText('Make cards draggable.')).toBeInTheDocument();
    expect(within(baton).getByText('Not written yet.')).toBeInTheDocument();
    expect(within(sheet).getByText(/Session 1/)).toBeInTheDocument();
    expect(within(sheet).getByText(/peak 158K/)).toBeInTheDocument();
    expect(within(sheet).getByText('Cards move between columns.')).toBeInTheDocument();
    expect(bridge.$fn('relay.task')).toHaveBeenCalledWith('p1', 'T002');

    await user.click(within(sheet).getByRole('button', { name: 'Move to' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Blocked' }));
    expect(bridge.$fn('relay.setStatus')).toHaveBeenCalledWith('p1', 'T002', 'blocked');
  });

  it('ticks an acceptance criterion and shows the journal in the detail', async () => {
    const { user, bridge } = open({
      'relay.task': {
        ...detail,
        task: { ...detail.task, body: '## Acceptance criteria\n\n- [ ] Drags\n- [x] Drops' },
      },
      'relay.journal': [
        { heading: '2026-11-28 09:30 session 1', lines: ['Result: continue', 'Tests: passed'] },
      ],
      'relay.toggleAcceptance': async () => undefined,
    });
    await user.click(
      within(await screen.findByRole('article', { name: 'T002 Task T002' })).getByRole('button'),
    );
    const sheet = await screen.findByRole('complementary', { name: 'T002 details' });
    const criteria = await within(sheet).findByRole('region', { name: 'Acceptance criteria' });
    expect(within(criteria).getByRole('checkbox', { name: 'Drops' })).toBeChecked();
    await user.click(within(criteria).getByRole('checkbox', { name: 'Drags' }));
    expect(bridge.$fn('relay.toggleAcceptance')).toHaveBeenCalledWith('p1', 'T002', 0, true);
    const journal = await within(sheet).findByRole('region', { name: 'Journal' });
    expect(journal).toHaveTextContent('session 1');
    expect(journal).toHaveTextContent('Result: continue · Tests: passed');
  });

  it('switches between the board views', async () => {
    const { user } = open({
      'relay.planPack': {
        plan: null,
        items: { milestone: [], decision: [], workaround: [], risk: [], question: [] },
      },
      'relay.revisits': [],
    });
    const views = await screen.findByRole('tablist', { name: 'Board views' });
    expect(within(views).getByRole('tab', { name: 'Board' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(within(views).getByRole('tab', { name: 'Overview' }));
    expect(await screen.findByRole('region', { name: 'The plan' })).toHaveTextContent(
      'No PLAN.md yet',
    );
    await user.click(within(views).getByRole('tab', { name: 'List' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    await user.click(within(views).getByRole('tab', { name: 'Records' }));
    expect(screen.getByRole('tablist', { name: 'Kind of record' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('opens straight on the task it was asked to focus', async () => {
    useRelayBoardStore.getState().open('p1', 'T002');
    renderWithProviders(<RelayBoardHost />, {
      bridge: { 'relay.board': board({ tasks }), 'relay.task': detail, 'projects.list': [] },
    });
    expect(await screen.findByRole('complementary', { name: 'T002 details' })).toBeInTheDocument();
  });

  it('filters the cards by epic', async () => {
    const { user } = open();
    await screen.findByRole('article', { name: 'T002 Task T002' });
    await user.click(screen.getByRole('button', { name: 'E02' }));
    expect(screen.queryByRole('article', { name: 'T002 Task T002' })).toBeNull();
    expect(screen.getByRole('article', { name: 'T003 Task T003' })).toBeInTheDocument();
  });

  it('shows the live leg on its card, and the relay controls in place of Run', async () => {
    open({
      'relay.board': board({
        tasks,
        active: run({ current: leg({ taskId: 'T002', contextTokens: 90_000 }) }),
      }),
    });
    const live = await screen.findByRole('article', { name: 'T002 Task T002' });
    expect(within(live).getByRole('meter', { name: 'Context used' })).toHaveAttribute(
      'aria-valuenow',
      '90000',
    );
    expect(screen.getByRole('region', { name: 'Relay in progress' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run relay' })).toBeNull();
  });

  it('shows a done card’s tokens used against its estimate on hover', async () => {
    const { user } = open({
      'relay.board': board({
        tasks: [
          card('T001', { status: 'done', estimate: 60_000, legCount: 1, legPeaks: [66_000] }),
        ],
      }),
    });
    await user.hover(await screen.findByRole('img', { name: 'Estimate 60K of 200K' }));
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('66Kof ~60K estimated');
    expect(tip).toHaveTextContent('6K over the estimate (10%)');
  });

  it('never uses the native title attribute', async () => {
    open();
    const dialog = await screen.findByRole('dialog', { name: 'CuraLink' });
    await within(dialog).findByRole('article', { name: 'T002 Task T002' });
    expect(dialog.querySelector('[title]')).toBeNull();
  });
});
