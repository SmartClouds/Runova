import type { ProposalEntry, RelayProposal } from '@runova/core';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentStatusStore } from '@/stores/agentStatusStore';
import { useRelayBoardStore } from '@/stores/relayBoardStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { useRelayPlannerStore } from './RelayPlannerPicker';
import { SplitIntoTasksDialog } from './SplitIntoTasksDialog';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

const PROPOSAL: RelayProposal = {
  summary: 'Two tasks.',
  add: [
    { id: 'T014', title: 'Search API', estimate: 90_000 },
    { id: 'T015', title: 'Search UI', estimate: 80_000, depends: ['T014'] },
  ],
  change: [],
  split: [],
  remove: [],
};
const ENTRIES: ProposalEntry[] = [
  { kind: 'add', id: 'T014', title: 'Search API', fields: [] },
  { kind: 'add', id: 'T015', title: 'Search UI', fields: [] },
];
const PLANNED = { ok: true, proposal: PROPOSAL, entries: ENTRIES, cliName: 'Claude Code' };
const APPLIED = {
  written: ['T014-search-api.md', 'T015-search-ui.md', 'T003-export.md'],
  removed: [],
  warnings: [],
};

const project = { id: 'p1', name: 'Apollo', folderPath: '/work/apollo', cliId: 'claude-code' };
const board = {
  projectId: 'p1',
  docsFolder: 'docs',
  exists: true,
  guidePresent: true,
  tasks: [
    { id: 'T003', title: 'Export', status: 'in-progress' },
    { id: 'T001', title: 'Login', status: 'done' },
  ],
  order: ['T001', 'T003'],
  cycles: [],
  missing: [],
  issues: [],
  settings: {},
  active: null,
};

function bridge(overrides: Record<string, unknown> = {}) {
  return {
    'projects.list': [project, { ...project, id: 'p2', name: 'Hermes' }],
    'cli.detectAll': [{ id: 'claude-code', installed: true }],
    'relay.decompose': async () => PLANNED,
    'relay.applyProposal': async () => APPLIED,
    'relay.start': async () => ({ ok: true, run: { id: 'r1' } }),
    'relay.board': async () => board,
    ...overrides,
  };
}

function open(props: Partial<Parameters<typeof SplitIntoTasksDialog>[0]> = {}, overrides = {}) {
  return renderWithProviders(
    <SplitIntoTasksDialog
      open
      onOpenChange={() => undefined}
      request="Add a patient search page"
      projectId="p1"
      {...props}
    />,
    { bridge: bridge(overrides) },
  );
}

async function plan(user: ReturnType<typeof open>['user']): Promise<void> {
  const button = await screen.findByRole('button', { name: 'Plan tasks' });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  await screen.findByRole('list', { name: 'Proposed changes' });
}

beforeEach(() => {
  useRelayPlannerStore.setState({ choice: null });
  useRelayBoardStore.setState({ projectId: null, focusTaskId: null });
  toast.error.mockClear();
  toast.success.mockClear();
});

describe('SplitIntoTasksDialog', () => {
  it('asks the planner for tasks with the request, the budget and the planner', async () => {
    const { user, bridge: fake } = open();

    expect(screen.getByRole('textbox', { name: 'What should the tasks deliver?' })).toHaveValue(
      'Add a patient search page',
    );
    await user.click(screen.getByRole('radio', { name: '400K' }));
    await plan(user);

    expect(fake.$fn('relay.decompose')).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'p1',
        request: 'Add a patient search page',
        budget: 400_000,
        cliId: 'claude-code',
        requestId: expect.stringMatching(/^relay-plan-/),
      }),
    );
    expect(screen.getByRole('listitem', { name: /New task T014/ })).toBeInTheDocument();
  });

  it('explains a planner that failed and lets the user try again', async () => {
    const { user } = open(
      {},
      {
        'relay.decompose': async () => ({ ok: false, error: 'Claude Code is not signed in.' }),
      },
    );

    const button = await screen.findByRole('button', { name: 'Plan tasks' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    expect(await screen.findByText('Claude Code is not signed in.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plan tasks' })).toBeEnabled();
  });

  it('cancels a planner that is still running', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { user, bridge: fake } = open(
      {},
      {
        'relay.decompose': () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
    );

    const button = await screen.findByRole('button', { name: 'Plan tasks' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByText(/is reading the project/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel planning' }));

    const requestId = (fake.$fn('relay.decompose').mock.calls[0][0] as { requestId: string })
      .requestId;
    expect(fake.$fn('relay.cancelPlanner')).toHaveBeenCalledWith(requestId);
    await act(async () => finish(PLANNED));
    expect(screen.queryByRole('list', { name: 'Proposed changes' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plan tasks' })).toBeInTheDocument();
  });

  it('adds the edited tasks and starts a relay on just those tasks', async () => {
    const { user, bridge: fake } = open();
    await plan(user);

    await user.click(screen.getByRole('button', { name: 'Leave out T015' }));
    await user.click(screen.getByRole('radio', { name: /Run now/ }));
    await user.click(screen.getByRole('switch', { name: 'Plan first' }));
    await user.click(screen.getByRole('button', { name: 'Add 1 task to board' }));

    await waitFor(() => expect(fake.$fn('relay.start')).toHaveBeenCalled());
    expect(fake.$fn('relay.applyProposal')).toHaveBeenCalledWith('p1', {
      ...PROPOSAL,
      add: [{ ...PROPOSAL.add[0], budget: 200_000 }],
    });
    expect(fake.$fn('relay.start')).toHaveBeenCalledWith({
      projectId: 'p1',
      only: ['T014', 'T015'],
      trigger: { kind: 'now' },
      options: { planFirst: true, keepRolling: false, runPastBudget: false },
    });
    expect(await screen.findByText(/Added T014 and T015/)).toBeInTheDocument();
  });

  it('keeps big tasks rolling when asked, and saves that for the project', async () => {
    const saved = {
      ...board,
      settings: { options: { keepRolling: false, runPastBudget: false } },
    };
    const { user, bridge: fake } = open(
      {},
      { 'relay.board': async () => saved, 'relay.saveSettings': async () => saved.settings },
    );
    const keepRolling = await screen.findByRole('checkbox', { name: /Keep handing off/ });
    const runPast = screen.getByRole('checkbox', { name: /Run past the budget/ });
    expect(keepRolling).not.toBeChecked();
    await user.click(keepRolling);
    await user.click(runPast);
    await plan(user);
    expect(fake.$fn('relay.decompose')).toHaveBeenCalledWith(
      expect.objectContaining({ keepRolling: true }),
    );

    await user.click(screen.getByRole('radio', { name: /Run now/ }));
    await user.click(screen.getByRole('button', { name: 'Add 2 tasks to board' }));

    await waitFor(() => expect(fake.$fn('relay.start')).toHaveBeenCalled());
    expect(fake.$fn('relay.saveSettings')).toHaveBeenCalledWith('p1', {
      options: { keepRolling: true, runPastBudget: true },
    });
    expect(fake.$fn('relay.start')).toHaveBeenCalledWith(
      expect.objectContaining({
        options: { planFirst: false, keepRolling: true, runPastBudget: true },
      }),
    );
  });

  it('plans parts with no budget in plan mode and writes the plan with them', async () => {
    const planned = {
      ...PLANNED,
      proposal: {
        ...PROPOSAL,
        plan: { title: 'Search' },
        milestones: [{ title: 'First cut' }, { title: 'Polish' }],
        questions: [{ title: 'Fuzzy?' }],
      },
    };
    const { user, bridge: fake } = open({}, { 'relay.decompose': async () => planned });
    await user.click(screen.getByRole('radio', { name: 'Plan only' }));
    expect(screen.queryByRole('radiogroup', { name: 'Session budget' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Keep handing off/ })).not.toBeInTheDocument();
    await plan(user);
    expect(fake.$fn('relay.decompose')).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'plan' }),
    );
    expect(
      screen.getByText('Also writes the plan, 2 milestones and 1 question.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /Run now/ }));
    await user.click(screen.getByRole('button', { name: 'Add 2 tasks to board' }));
    await waitFor(() => expect(fake.$fn('relay.start')).toHaveBeenCalled());
    expect(fake.$fn('relay.applyProposal')).toHaveBeenCalledWith('p1', planned.proposal, {
      mode: 'plan',
    });
    expect(fake.$fn('relay.start')).toHaveBeenCalledWith(
      expect.objectContaining({
        options: { planFirst: false, keepRolling: true, runPastBudget: true },
      }),
    );
  });

  it('starts with the over-budget choices the project saved', async () => {
    open(
      {},
      {
        'relay.board': async () => ({
          ...board,
          settings: { options: { keepRolling: true, runPastBudget: false } },
        }),
      },
    );
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /Keep handing off/ })).toBeChecked(),
    );
    expect(screen.getByRole('checkbox', { name: /Run past the budget/ })).not.toBeChecked();
  });

  it('only adds the tasks when the user chose to', async () => {
    const start = vi.fn();
    const { user } = open({}, { 'relay.start': start });
    await plan(user);

    await user.click(screen.getByRole('button', { name: 'Add 2 tasks to board' }));

    expect(await screen.findByText(/Added T014 and T015/)).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open board' }));
    expect(useRelayBoardStore.getState().projectId).toBe('p1');
  });

  it('starts after another task is done', async () => {
    const { user, bridge: fake } = open();
    await plan(user);

    await user.click(screen.getByRole('radio', { name: /After a task/ }));
    await user.click(screen.getByRole('combobox', { name: 'Task to wait for' }));
    await user.click(await screen.findByRole('option', { name: /T003 Export/ }));
    await user.click(screen.getByRole('button', { name: 'Add 2 tasks to board' }));

    await waitFor(() => expect(fake.$fn('relay.start')).toHaveBeenCalled());
    expect(fake.$fn('relay.start')).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: { kind: 'after-task', projectId: 'p1', taskId: 'T003' },
        options: { planFirst: false, keepRolling: false, runPastBudget: false },
      }),
    );
  });

  it('starts after an agent session that is working now', async () => {
    useWorkspaceStore.getState().openProject('p1');
    const tabId = useWorkspaceStore
      .getState()
      .addTerminal('p1', { title: 'Claude Code', cliId: 'claude-code', cwd: '/work/apollo' });
    useAgentStatusStore.setState({ statuses: { [tabId]: 'working' } });
    const { user, bridge: fake } = open();
    await plan(user);

    await user.click(screen.getByRole('radio', { name: /After a session/ }));
    await user.click(screen.getByRole('combobox', { name: 'Session to wait for' }));
    await user.click(await screen.findByRole('option', { name: /Claude Code/ }));
    await user.click(screen.getByRole('button', { name: 'Add 2 tasks to board' }));

    await waitFor(() => expect(fake.$fn('relay.start')).toHaveBeenCalled());
    expect(fake.$fn('relay.start')).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: { kind: 'after-session', sessionId: tabId, label: 'Apollo · Claude Code' },
      }),
    );
  });

  it('starts at a chosen time', async () => {
    const { user, bridge: fake } = open();
    await plan(user);

    await user.click(screen.getByRole('radio', { name: /At a time/ }));
    fireEvent.change(screen.getByLabelText('Start at'), {
      target: { value: '2030-01-02T09:30' },
    });
    await user.click(screen.getByRole('button', { name: 'Add 2 tasks to board' }));

    await waitFor(() => expect(fake.$fn('relay.start')).toHaveBeenCalled());
    expect(fake.$fn('relay.start')).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: { kind: 'at', at: new Date('2030-01-02T09:30').getTime() },
      }),
    );
  });

  it('lets the user pick the project when it opens from the Prompt Builder', async () => {
    const { user, bridge: fake } = open({ projectId: null });

    expect(screen.getByRole('button', { name: 'Plan tasks' })).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: 'Hermes' }));
    await plan(user);

    expect(fake.$fn('relay.decompose')).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p2' }),
    );
  });

  const ASKED = {
    ok: true,
    cliName: 'Claude Code',
    questions: [
      { question: 'Patients or doctors?', options: ['Patients', 'Doctors'] },
      { question: 'Should archived records show?', options: [] },
    ],
  };

  async function ask(user: ReturnType<typeof open>['user']): Promise<void> {
    const button = await screen.findByRole('button', { name: 'Plan tasks' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await screen.findByRole('region', { name: 'Questions before planning' });
  }

  it('shows the questions the planner asks first, and plans with the answers', async () => {
    const decompose = vi.fn().mockResolvedValueOnce(ASKED).mockResolvedValueOnce(PLANNED);
    const { user } = open({}, { 'relay.decompose': decompose });
    await ask(user);

    expect(screen.getByText(/^Claude Code.* has questions before it plans$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Plan tasks' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Patients' }));
    expect(screen.getByRole('textbox', { name: 'Patients or doctors?' })).toHaveValue('Patients');
    expect(screen.getByRole('button', { name: 'Patients' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: /Plan with these answers/ }));

    await screen.findByRole('list', { name: 'Proposed changes' });
    expect(decompose).toHaveBeenLastCalledWith(
      expect.objectContaining({
        request: 'Add a patient search page',
        answers: [
          { question: 'Patients or doctors?', answer: 'Patients' },
          {
            question: 'Should archived records show?',
            answer: 'No preference. Choose what fits the project best.',
          },
        ],
      }),
    );
    expect(decompose.mock.lastCall?.[0]).not.toHaveProperty('noQuestions');
  });

  it('keeps earlier answers for the next round, and plans without asking when skipped', async () => {
    const decompose = vi
      .fn()
      .mockResolvedValueOnce(ASKED)
      .mockResolvedValueOnce({
        ...ASKED,
        questions: [{ question: 'Fuzzy matching too?', options: [] }],
      })
      .mockResolvedValueOnce(PLANNED);
    const { user } = open({}, { 'relay.decompose': decompose });
    await ask(user);
    await user.type(screen.getByRole('textbox', { name: 'Patients or doctors?' }), 'Doctors');
    await user.click(screen.getByRole('button', { name: /Plan with these answers/ }));

    expect(await screen.findByText('Fuzzy matching too?')).toBeInTheDocument();
    expect(screen.getByText('2 earlier answers')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Plan without answering' }));

    await screen.findByRole('list', { name: 'Proposed changes' });
    expect(decompose).toHaveBeenLastCalledWith(
      expect.objectContaining({
        noQuestions: true,
        answers: [
          { question: 'Patients or doctors?', answer: 'Doctors' },
          expect.objectContaining({ question: 'Should archived records show?' }),
        ],
      }),
    );
  });

  it('drops the questions on discard and starts the request over', async () => {
    const decompose = vi.fn().mockResolvedValueOnce(ASKED).mockResolvedValueOnce(PLANNED);
    const { user } = open({}, { 'relay.decompose': decompose });
    await ask(user);
    await user.click(screen.getByRole('button', { name: 'Discard' }));

    expect(
      screen.queryByRole('region', { name: 'Questions before planning' }),
    ).not.toBeInTheDocument();
    await plan(user);
    expect(decompose.mock.lastCall?.[0]).not.toHaveProperty('answers');
  });

  it('lists the questions a plan leaves open, not just how many', async () => {
    const planned = {
      ...PLANNED,
      proposal: { ...PROPOSAL, questions: [{ title: 'Fuzzy?', question: 'Typos too?' }] },
    };
    const { user } = open({}, { 'relay.decompose': async () => planned });
    await plan(user);
    expect(screen.getByText('Questions the plan leaves open')).toBeInTheDocument();
    expect(screen.getByText('Fuzzy?')).toBeInTheDocument();
    expect(screen.getByText(': Typos too?')).toBeInTheDocument();
  });

  it('never uses the native title attribute', async () => {
    const { user } = open();
    await plan(user);
    expect(document.body.querySelector('[title]')).toBeNull();
  });
});
