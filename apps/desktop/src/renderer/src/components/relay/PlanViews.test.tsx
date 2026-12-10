import { parseItemFile, parsePlanFile, renderItemFile, renderPlanFile } from '@runova/core';
import { DEFAULT_SETTINGS } from '@shared/defaultSettings';
import type { RelayPlanPack } from '@shared/relayTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { RelayOverview, RelayRecords, RelayRoadmap, RelayTaskList } from './PlanViews';
import { RelayItemDialog } from './RelayItemDialog';
import { TaskEditDialog } from './TaskEditDialog';
import { board, card } from './testing/fixtures';

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

const milestone = parseItemFile(
  'milestone',
  'M001-pilot.md',
  renderItemFile({ kind: 'milestone', id: 'M001', title: 'Pilot', target: '2026-01-01' }),
);
const workaround = parseItemFile(
  'workaround',
  'W001-pin.md',
  renderItemFile({
    kind: 'workaround',
    id: 'W001',
    title: 'Pin zod',
    dependency: 'zod',
    waitingFor: '4.7.0',
    sections: { 'What we did': 'Pinned zod to 4.6.' },
  }),
);
const question = parseItemFile(
  'question',
  'Q001-ward.md',
  renderItemFile({ kind: 'question', id: 'Q001', title: 'Which ward first?' }),
);

function pack(overrides: Partial<RelayPlanPack['items']> = {}): RelayPlanPack {
  return {
    plan: parsePlanFile(
      renderPlanFile({ title: 'Paperless clinic', mode: 'plan', goal: 'No more paper charts.' }),
    ),
    items: {
      milestone: [milestone],
      decision: [],
      workaround: [workaround],
      risk: [],
      question: [question],
      ...overrides,
    },
  };
}

const tasks = [
  card('T001', { title: 'Import charts', status: 'done', milestone: 'M001', priority: 'p1' }),
  card('T002', { title: 'Ward view', status: 'blocked', milestone: 'M001', priority: 'p0' }),
  card('T003', { title: 'Reports', status: 'todo', labels: ['later'] }),
];

const revisits = [{ id: 'W001', title: 'Pin zod', state: 'ready', reason: 'zod 4.7.1 is out.' }];

beforeEach(() => {
  for (const fn of Object.values(toast)) fn.mockClear();
});

describe('RelayOverview', () => {
  it('shows the plan, progress by milestone and what needs attention', async () => {
    const onSelectTask = vi.fn();
    const { user } = renderWithProviders(
      <RelayOverview
        board={board({ tasks })}
        pack={pack()}
        onSelectTask={onSelectTask}
        onEditPlan={vi.fn()}
      />,
      { bridge: { 'relay.revisits': async () => revisits } },
    );
    expect(screen.getByRole('region', { name: 'Paperless clinic' })).toHaveTextContent(
      'No more paper charts.',
    );
    expect(screen.getByRole('progressbar', { name: 'Done overall' })).toHaveAttribute(
      'aria-valuenow',
      '33',
    );
    expect(screen.getByRole('progressbar', { name: 'M001 done' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );
    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(needs).toHaveTextContent('Which ward first?');
    await user.click(within(needs).getByRole('button', { name: /T002/ }));
    expect(onSelectTask).toHaveBeenCalledWith('T002');
    expect(await screen.findByText(/Ready to revisit/, { selector: 'span' })).toBeInTheDocument();
  });
});

/** Opens one of the app's dropdowns and picks a row. */
async function pick(
  user: { click: (element: Element) => Promise<void> },
  field: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('RelayTaskList', () => {
  it('sorts and filters the tasks', async () => {
    const { user } = renderWithProviders(
      <RelayTaskList board={board({ tasks })} pack={pack()} onSelectTask={vi.fn()} />,
    );
    const ids = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0].textContent);
    expect(ids()).toEqual(['T001', 'T002', 'T003']);
    await user.click(screen.getByRole('button', { name: /Priority/ }));
    expect(ids()).toEqual(['T002', 'T001', 'T003']);
    await pick(user, 'Filter by label', 'later');
    expect(ids()).toEqual(['T003']);
    await pick(user, 'Filter by label', 'Any label');
    expect(ids()).toEqual(['T002', 'T001', 'T003']);
    await user.type(screen.getByRole('textbox', { name: 'Search tasks' }), 'ward');
    expect(ids()).toEqual(['T002']);
  });

  it('filters by status, priority and milestone, and goes back to all of them', async () => {
    const { user } = renderWithProviders(
      <RelayTaskList board={board({ tasks })} pack={pack()} onSelectTask={vi.fn()} />,
    );
    const count = () => screen.getByText(/^\d of 3$/).textContent;
    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toHaveTextContent(
      'Any status',
    );
    await pick(user, 'Filter by milestone', 'M001 Pilot');
    expect(count()).toBe('2 of 3');
    await pick(user, 'Filter by priority', 'P0 Urgent');
    expect(count()).toBe('1 of 3');
    await pick(user, 'Filter by status', 'Done');
    expect(count()).toBe('0 of 3');
    await pick(user, 'Filter by priority', 'Any priority');
    expect(count()).toBe('1 of 3');
    await pick(user, 'Filter by status', 'Any status');
    await pick(user, 'Filter by milestone', 'Any milestone');
    expect(count()).toBe('3 of 3');
  });
});

describe('RelayRoadmap', () => {
  it('lays the milestones out with their tasks and says when one is late', () => {
    renderWithProviders(
      <RelayRoadmap board={board({ tasks })} pack={pack()} onSelectTask={vi.fn()} />,
    );
    const pilot = screen.getByRole('region', { name: 'M001 Pilot' });
    expect(pilot).toHaveTextContent('late');
    expect(within(pilot).getByRole('button', { name: 'T001' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'No milestone' })).toHaveTextContent('T003');
  });
});

describe('RelayRecords', () => {
  it('flags a workaround whose fix is out and turns it into a task', async () => {
    const { user, bridge } = renderWithProviders(
      <RelayRecords board={board({ tasks })} pack={pack()} />,
      {
        bridge: {
          'relay.revisits': async () => revisits,
          'relay.fixWorkaround': async () => 'T004',
        },
      },
    );
    expect(screen.getByRole('tab', { name: /Decisions \(0\)/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(screen.getByRole('tab', { name: /Workarounds \(1\)/ }));
    const row = screen.getByRole('listitem', { name: 'W001 Pin zod' });
    expect(row).toHaveTextContent('Pinned zod to 4.6.');
    await waitFor(() => expect(row).toHaveTextContent('Ready to revisit'));
    await user.click(within(row).getByRole('button', { name: 'Fix with AI' }));
    await waitFor(() =>
      expect(bridge.$fn('relay.fixWorkaround')).toHaveBeenCalledWith('p1', 'W001'),
    );
    expect(toast.success).toHaveBeenCalledWith('Added T004 to take out W001', expect.anything());
  });
});

describe('RelayItemDialog', () => {
  it('adds a workaround with what it waits for', async () => {
    const onOpenChange = vi.fn();
    const { user, bridge } = renderWithProviders(
      <RelayItemDialog
        open
        onOpenChange={onOpenChange}
        projectId="p1"
        kind="workaround"
        item={null}
      />,
      { bridge: { 'relay.saveItem': async () => 'W002' } },
    );
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Patch the parser');
    await user.type(screen.getByRole('textbox', { name: 'Package it waits on' }), 'yaml');
    await user.type(screen.getByRole('textbox', { name: 'Version with the fix' }), '2.9.0');
    await user.type(screen.getByRole('textbox', { name: 'Why' }), 'It drops comments.');
    await user.click(screen.getByRole('button', { name: 'Add workaround' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(bridge.$fn('relay.saveItem')).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({
        kind: 'workaround',
        title: 'Patch the parser',
        status: 'open',
        fields: expect.objectContaining({
          dependency: 'yaml',
          waitingFor: '2.9.0',
          ecosystem: null,
        }),
        sections: expect.objectContaining({ Why: 'It drops comments.' }),
      }),
    );
  });

  it('changes the status of a record that exists', async () => {
    const { user, bridge } = renderWithProviders(
      <RelayItemDialog
        open
        onOpenChange={vi.fn()}
        projectId="p1"
        kind="question"
        item={question}
      />,
      { bridge: { 'relay.saveItem': async () => 'Q001' } },
    );
    await pick(user, 'Status', 'answered');
    await user.type(screen.getByRole('textbox', { name: 'Answer' }), 'Ward A.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(bridge.$fn('relay.saveItem')).toHaveBeenCalledWith(
        'p1',
        expect.objectContaining({
          id: 'Q001',
          status: 'answered',
          sections: expect.objectContaining({ Answer: 'Ward A.' }),
        }),
      ),
    );
  });
});

describe('RelayItemDialog for a risk', () => {
  it('sets a level, and saves one put back to Not set as empty', async () => {
    const { user, bridge } = renderWithProviders(
      <RelayItemDialog open onOpenChange={vi.fn()} projectId="p1" kind="risk" item={null} />,
      { bridge: { 'relay.saveItem': async () => 'R001' } },
    );
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Ward has no wifi');
    expect(screen.getByRole('combobox', { name: 'Impact' })).toHaveTextContent('Not set');
    await pick(user, 'Impact', 'high');
    await pick(user, 'Likelihood', 'low');
    await pick(user, 'Likelihood', 'Not set');
    await user.click(screen.getByRole('button', { name: 'Add risk' }));
    await waitFor(() =>
      expect(bridge.$fn('relay.saveItem')).toHaveBeenCalledWith(
        'p1',
        expect.objectContaining({
          fields: expect.objectContaining({ impact: 'high', likelihood: null }),
        }),
      ),
    );
  });
});

describe('TaskEditDialog', () => {
  it('adds a task with its fields and its spec', async () => {
    const onCreated = vi.fn();
    const { user, bridge } = renderWithProviders(
      <TaskEditDialog
        open
        onOpenChange={vi.fn()}
        projectId="p1"
        task={null}
        body=""
        milestones={[milestone]}
        onCreated={onCreated}
      />,
      {
        bridge: {
          'relay.createTask': async () => 'T009',
          'relay.saveTaskBody': async () => undefined,
        },
      },
    );
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Export');
    await user.click(screen.getByRole('combobox', { name: 'Priority' }));
    await user.click(await screen.findByRole('option', { name: 'P1 High' }));
    await user.click(screen.getByRole('combobox', { name: 'Milestone' }));
    await user.click(await screen.findByRole('option', { name: 'M001 Pilot' }));
    await user.type(screen.getByRole('textbox', { name: 'Labels' }), 'csv, reports');
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('T009'));
    expect(bridge.$fn('relay.createTask')).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({
        title: 'Export',
        priority: 'p1',
        milestone: 'M001',
        labels: ['csv', 'reports'],
      }),
    );
    expect(bridge.$fn('relay.saveTaskBody')).toHaveBeenCalledWith(
      'p1',
      'T009',
      expect.stringContaining('## Acceptance criteria'),
    );
  });

  it('saves only the fields of a task that exists, and its body when it changed', async () => {
    const { user, bridge } = renderWithProviders(
      <TaskEditDialog
        open
        onOpenChange={vi.fn()}
        projectId="p1"
        task={card('T002', { title: 'Ward view', priority: 'p0' })}
        body="## Goal\n\nShow the ward."
        milestones={[]}
      />,
      { bridge: { 'relay.updateTask': async () => undefined } },
    );
    await user.click(screen.getByRole('combobox', { name: 'Size' }));
    await user.click(await screen.findByRole('option', { name: 'L' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(bridge.$fn('relay.updateTask')).toHaveBeenCalledWith(
        'p1',
        'T002',
        expect.objectContaining({ title: 'Ward view', priority: 'p0', size: 'l' }),
      ),
    );
    expect(() => bridge.$fn('relay.saveTaskBody')).toThrow();
  });

  it('picks the due day in the calendar and clears the priority', async () => {
    const { user, bridge } = renderWithProviders(
      <TaskEditDialog
        open
        onOpenChange={vi.fn()}
        projectId="p1"
        task={card('T002', { title: 'Ward view', priority: 'p0', due: '2026-11-16' })}
        body=""
        milestones={[]}
      />,
      { bridge: { 'relay.updateTask': async () => undefined } },
    );
    const due = screen.getByRole('button', { name: 'Due' });
    expect(due).toHaveTextContent('Nov 16, 2026');
    await user.click(due);
    await user.click(await screen.findByRole('button', { name: /November 20, 2026/ }));
    expect(due).toHaveTextContent('Nov 20, 2026');
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('None');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(bridge.$fn('relay.updateTask')).toHaveBeenCalledWith(
        'p1',
        'T002',
        expect.objectContaining({ due: '2026-11-20', priority: null }),
      ),
    );
  });

  describe('Fill with AI', () => {
    const drafted = {
      title: 'Export reports as CSV',
      priority: 'high',
      size: 'm',
      milestone: 'M001',
      labels: ['csv', 'reports'],
      depends: ['T001', 'T404'],
      agent: null,
      due: '2026-12-20',
      spec: '## Goal\n\nUsers can download reports.',
    };
    const relayBoard = board({
      tasks: [card('T001', { title: 'Import charts', labels: ['api'] }), card('T002')],
    });

    function renderNew(
      bridge: Record<string, unknown>,
      task: ReturnType<typeof card> | null = null,
    ) {
      const onCreated = vi.fn();
      const rendered = renderWithProviders(
        <TaskEditDialog
          open
          onOpenChange={vi.fn()}
          projectId="p1"
          task={task}
          body={task ? '## Goal\n\nShow the ward.' : ''}
          milestones={[milestone]}
          onCreated={onCreated}
        />,
        {
          bridge: {
            'relay.board': async () => relayBoard,
            'relay.createTask': async () => 'T009',
            'relay.updateTask': async () => undefined,
            'relay.saveTaskBody': async () => undefined,
            ...bridge,
          },
        },
      );
      return { ...rendered, onCreated };
    }

    beforeEach(() => {
      toast.error.mockClear();
    });

    it('fills every field from the request, and adds the task only when asked', async () => {
      const { user, bridge, onCreated } = renderNew({
        'ai.ask': vi.fn(async () => ({ ok: true, text: JSON.stringify(drafted) })),
      });
      await user.type(
        screen.getByRole('textbox', { name: 'Describe the task' }),
        'CSV export for reports, high priority',
      );
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));

      await waitFor(() =>
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Export reports as CSV'),
      );
      const [input] = bridge.$fn('ai.ask').mock.calls[0] as [{ prompt: string; provider: string }];
      expect(input.provider).toBe('openai');
      expect(input.prompt).toContain('CSV export for reports, high priority');
      expect(input.prompt).toContain('T001 Import charts');
      expect(input.prompt).toContain('M001 Pilot');
      expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('P1 High');
      expect(screen.getByRole('combobox', { name: 'Size' })).toHaveTextContent('M');
      expect(screen.getByRole('combobox', { name: 'Milestone' })).toHaveTextContent('M001 Pilot');
      expect(screen.getByRole('textbox', { name: 'Labels' })).toHaveValue('csv, reports');
      expect(screen.getByRole('textbox', { name: 'Depends on' })).toHaveValue('T001');
      expect(screen.getByRole('textbox', { name: 'Spec (Markdown)' })).toHaveValue(
        '## Goal\n\nUsers can download reports.',
      );
      expect(screen.getByText(/Filled by AI/)).toBeInTheDocument();
      expect(() => bridge.$fn('relay.createTask')).toThrow();

      await user.click(screen.getByRole('button', { name: 'Add task' }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith('T009'));
      expect(bridge.$fn('relay.createTask')).toHaveBeenCalledWith(
        'p1',
        expect.objectContaining({
          title: 'Export reports as CSV',
          priority: 'p1',
          size: 'm',
          milestone: 'M001',
          labels: ['csv', 'reports'],
          depends: ['T001'],
          due: '2026-12-20',
        }),
      );
      expect(bridge.$fn('relay.saveTaskBody')).toHaveBeenCalledWith(
        'p1',
        'T009',
        '## Goal\n\nUsers can download reports.',
      );
    });

    it('sends the task as it is when editing one', async () => {
      const { user, bridge } = renderNew(
        { 'ai.ask': vi.fn(async () => ({ ok: true, text: JSON.stringify(drafted) })) },
        card('T002', { title: 'Ward view', priority: 'p0' }),
      );
      await user.type(screen.getByRole('textbox', { name: 'Describe the task' }), 'lower it');
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));
      await waitFor(() => expect(bridge.$fn('ai.ask')).toHaveBeenCalled());
      const [input] = bridge.$fn('ai.ask').mock.calls[0] as [{ prompt: string }];
      expect(input.prompt).toContain('"title": "Ward view"');
      expect(input.prompt).toContain('"priority": "p0"');
      expect(input.prompt).toContain('Show the ward.');
    });

    it('goes to the default CLI when Settings says Prompt Builder writes with it', async () => {
      const { user, bridge } = renderNew({
        'settings.get': async () => ({ ...DEFAULT_SETTINGS, promptBuilderEngine: 'cli' }),
        'ai.askCli': vi.fn(async () => ({
          ok: true,
          text: JSON.stringify(drafted),
          cliName: 'Claude Code',
        })),
      });
      await user.type(screen.getByRole('textbox', { name: 'Describe the task' }), 'csv');
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));
      await waitFor(() =>
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Export reports as CSV'),
      );
      expect(bridge.$fn('ai.askCli')).toHaveBeenCalledTimes(1);
    });

    it('says what to set up when the provider has no model, without asking it', async () => {
      const ask = vi.fn();
      const { user } = renderNew({
        'settings.get': async () => ({ ...DEFAULT_SETTINGS, openaiModel: '' }),
        'ai.ask': ask,
      });
      await user.type(screen.getByRole('textbox', { name: 'Describe the task' }), 'csv');
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Set a openai model in Settings first.'),
      );
      expect(ask).not.toHaveBeenCalled();
    });

    it('keeps the form and shows why when the answer is not a task', async () => {
      const { user } = renderNew({
        'ai.ask': async () => ({ ok: true, text: 'Sorry, I cannot help with that.' }),
      });
      await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Mine');
      await user.type(screen.getByRole('textbox', { name: 'Describe the task' }), 'csv');
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));
      expect(await screen.findByText('The answer had no JSON task in it.')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Mine');
    });

    it('shows the error the provider gave', async () => {
      const { user } = renderNew({
        'ai.ask': async () => ({
          ok: false,
          text: '',
          error: 'Set an OpenAI API key in Settings first.',
        }),
      });
      await user.type(screen.getByRole('textbox', { name: 'Describe the task' }), 'csv');
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));
      expect(
        await screen.findByText('Set an OpenAI API key in Settings first.'),
      ).toBeInTheDocument();
    });

    it('stops a fill on Stop and leaves the form alone', async () => {
      const answer = vi.fn<(value: { ok: boolean; text: string }) => void>();
      const late = new Promise<{ ok: boolean; text: string }>((resolve) =>
        answer.mockImplementation(resolve),
      );
      const { user, bridge } = renderNew({
        'ai.ask': vi.fn(() => late),
        'ai.cancel': vi.fn(async () => true),
      });
      await user.type(screen.getByRole('textbox', { name: 'Describe the task' }), 'csv');
      expect(screen.getByRole('button', { name: 'Fill with AI' })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: 'Fill with AI' }));
      await user.click(await screen.findByRole('button', { name: 'Stop' }));
      const [input] = bridge.$fn('ai.ask').mock.calls[0] as [{ requestId: string }];
      expect(bridge.$fn('ai.cancel')).toHaveBeenCalledWith(input.requestId);
      answer({ ok: true, text: JSON.stringify(drafted) });
      await screen.findByRole('button', { name: 'Fill with AI' });
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('');
    });

    it('needs a request before it can fill', () => {
      renderNew({});
      expect(screen.getByRole('button', { name: 'Fill with AI' })).toBeDisabled();
    });
  });
});
