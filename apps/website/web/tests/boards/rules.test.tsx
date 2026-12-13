// @vitest-environment jsdom
import '../setup/dom';
// The page loads this panel when first opened. Loaded here instead, so a cold Vite cache does not eat
// into the time a test waits for it.
import '@boards-shared/ui/Automation';
import type { BoardRule } from '@boards-shared/model';
import { aBoard, aCard, aContent, aList } from '@boards-shared/testing';
import BoardPage from '@boards-shared/ui/BoardPage';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SharedBoardPage from '../../src/components/account/boards/SharedBoardPage';
import { fakeFetch, json, problem } from '../helpers/fakeAdminFetch';

/** What a board does by itself, and how it is shown to others and taken out (E142). */

vi.mock('../../src/components/account/hub', () => ({
  connectHub: (handlers: { state: (state: string) => void }) => {
    handlers.state('live');
    return () => undefined;
  },
}));

const CONTENT = aContent({
  board: aBoard({ name: 'Launch plan' }),
  lists: [aList(1, { name: 'To do' }), aList(2, { name: 'Done' })],
  labels: [{ id: 5, name: 'Bug', color: 'red', position: 100, boardId: 1, revision: 1 }],
  people: [
    { userId: 3, displayName: 'Sam Reed', teamRole: 'owner', boardRole: null, access: 'manage' },
  ],
  cards: [aCard(1, { title: 'Write the brief' })],
});

const aRule = (over: Partial<BoardRule> = {}): BoardRule => ({
  id: 50,
  boardId: 1,
  name: 'Tidy up',
  enabled: true,
  trigger: { type: 'card-added', listId: 2 },
  conditions: [],
  actions: [{ type: 'complete' }],
  createdBy: 3,
  createdByName: 'Sam Reed',
  createdAt: '2026-12-01T09:00:00Z',
  nextRunAt: null,
  lastRunAt: null,
  runCount: 4,
  problem: null,
  ...over,
});

async function open(
  row: string,
  over: Parameters<typeof fakeFetch>[0] = {},
  content: typeof CONTENT = CONTENT,
) {
  const api = fakeFetch({
    'GET /api/v1/boards/1': json(content),
    'GET /api/v1/boards/1/changes*': problem(503, 'unavailable'),
    'POST /api/v1/boards/1/visits': new Response(null, { status: 204 }),
    'GET /api/v1/boards/1/rules': json({ items: [aRule()] }),
    ...over,
  });
  render(<BoardPage boardId={1} meId={3} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Board menu' }));
  await userEvent.click(await screen.findByRole('button', { name: row }));
  return api;
}
const body = (api: ReturnType<typeof fakeFetch>, key: string) => api.calls(key).at(-1)?.json();

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  window.history.replaceState(null, '', '/account/boards/1');
  localStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});

describe('automation', () => {
  it('lists the rules as sentences, with what is wrong with one', async () => {
    await open('Automation', {
      'GET /api/v1/boards/1/rules': json({
        items: [aRule(), aRule({ id: 51, name: 'Broken', problem: 'The list it names is gone.' })],
      }),
    });
    const list = await screen.findByRole('list', { name: 'Rules' });
    expect(within(list).getAllByText('When a card gets to "Done", mark it as done.')).toHaveLength(
      2,
    );
    expect(within(list).getByText(/The list it names is gone/)).toBeInTheDocument();
  });

  it('turns a rule off and on, and deletes it after asking', async () => {
    const api = await open('Automation', {
      'PATCH /api/v1/board-rules/50': json(aRule({ enabled: false })),
      'DELETE /api/v1/board-rules/50': new Response(null, { status: 204 }),
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Tidy up is on' }));
    expect(body(api, 'PATCH /api/v1/board-rules/50')).toEqual({ enabled: false });
    await userEvent.click(screen.getByRole('button', { name: 'Delete Tidy up' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete the rule' }));
    await waitFor(() => expect(api.calls('DELETE /api/v1/board-rules/50')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('Tidy up')).toBeNull());
  });

  it('builds a rule from When, If and Then', async () => {
    const api = await open('Automation', {
      'POST /api/v1/boards/1/rules': json(aRule({ id: 52, name: 'Bugs first' }), { status: 201 }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New rule' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Bugs first');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'When' }), 'card-created');
    await userEvent.click(screen.getByRole('button', { name: 'Add a condition' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Condition 1' }), 'label');
    const first = screen.getByRole('combobox', { name: 'Action 1' });
    await userEvent.selectOptions(first, 'move');
    const action = first.closest('li') as HTMLElement;
    await userEvent.selectOptions(within(action).getByRole('combobox', { name: 'List' }), '2');
    await userEvent.selectOptions(within(action).getByRole('combobox', { name: 'Place' }), 'top');
    expect(
      screen.getByText(
        'When a card is made and it has the label "Bug", move it to the top of "Done".',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save the rule' }));
    await waitFor(() =>
      expect(body(api, 'POST /api/v1/boards/1/rules')).toEqual({
        name: 'Bugs first',
        enabled: true,
        trigger: { type: 'card-created' },
        conditions: [{ type: 'label', labelId: 5 }],
        actions: [{ type: 'move', listId: 2, place: 'top' }],
      }),
    );
    expect(await screen.findByText('Bugs first')).toBeInTheDocument();
  });

  it('says what is missing, and what the server says, beside the part', async () => {
    const api = await open('Automation', {
      'PATCH /api/v1/board-rules/50': problem(400, 'validation', {
        errors: { 'actions[1]': ['The text is too long.'] },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Change Tidy up' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add an action' }));
    const second = screen.getByRole('combobox', { name: 'Action 2' });
    await userEvent.selectOptions(second, 'comment');
    await userEvent.click(screen.getByRole('button', { name: 'Save the rule' }));
    const action = second.closest('li') as HTMLElement;
    expect(within(action).getByRole('alert')).toHaveTextContent('Write the text.');
    expect(api.calls('PATCH /api/v1/board-rules/50')).toHaveLength(0);
    await userEvent.type(within(action).getByRole('textbox', { name: 'Text' }), 'Done by ');
    await userEvent.click(within(action).getByRole('button', { name: 'Who did it' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save the rule' }));
    await waitFor(() =>
      expect(within(action).getByRole('alert')).toHaveTextContent('The text is too long.'),
    );
    expect(body(api, 'PATCH /api/v1/board-rules/50')).toMatchObject({
      actions: [{ type: 'complete' }, { type: 'comment', text: 'Done by {person}' }],
    });
  });

  it('starts from a ready-made rule', async () => {
    await open('Automation', { 'GET /api/v1/boards/1/rules': json({ items: [] }) });
    await userEvent.click(await screen.findByRole('button', { name: /^Done in Done/ }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Done in Done');
    expect(screen.getByRole('combobox', { name: 'When' })).toHaveValue('card-added');
  });

  it('shows what a rule did', async () => {
    const run = {
      id: 1,
      ruleId: 50,
      cardId: 1,
      cardTitle: 'Write the brief',
      cards: 1,
      problem: null,
      actorId: 3,
      actorName: 'Sam Reed',
      at: '2026-12-12T09:00:00Z',
    };
    await open('Automation', {
      'GET /api/v1/board-rules/50/runs*': json({
        items: [run, { ...run, id: 2, cards: 0, problem: 'The board is full.' }],
        page: 1,
        pageSize: 25,
        totalItems: 2,
        totalPages: 1,
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'What Tidy up did' }));
    expect(await screen.findAllByText('Write the brief')).not.toHaveLength(0);
    expect(screen.getByText('The board is full.')).toBeInTheDocument();
  });

  it('is only to read for who does not manage the board', async () => {
    await open('Automation', {}, { ...CONTENT, board: aBoard({ access: 'write' }) });
    await screen.findByText('Tidy up');
    expect(screen.queryByRole('button', { name: 'New rule' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Tidy up is on' })).toBeNull();
  });
});

describe('the share link', () => {
  it('is off, turned on, copied and turned off again', async () => {
    // Gives jsdom a clipboard.
    userEvent.setup();
    const share = {
      url: 'https://runovahq.com/b/secret-key',
      createdAt: '2026-12-01T09:00:00Z',
      createdByName: 'Sam Reed',
    };
    const api = await open('Share with a link', {
      'GET /api/v1/boards/1/shares/current': problem(404, 'not-found'),
      'PUT /api/v1/boards/1/shares/current': json(share),
      'DELETE /api/v1/boards/1/shares/current': new Response(null, { status: 204 }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Make a link' }));
    expect(await screen.findByRole('textbox', { name: 'Link' })).toHaveValue(share.url);
    const copied = vi.spyOn(navigator.clipboard, 'writeText');
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(copied).toHaveBeenCalledWith(share.url);
    await userEvent.click(screen.getByRole('button', { name: 'Turn it off' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off the link' }));
    await waitFor(() =>
      expect(api.calls('DELETE /api/v1/boards/1/shares/current')).toHaveLength(1),
    );
    expect(await screen.findByRole('button', { name: 'Make a link' })).toBeInTheDocument();
  });

  it('is not offered to who can not make one', async () => {
    fakeFetch({
      'GET /api/v1/boards/1': json({ ...CONTENT, board: aBoard({ access: 'write' }) }),
    });
    render(<BoardPage boardId={1} meId={3} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Board menu' }));
    expect(await screen.findByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share with a link' })).toBeNull();
  });
});

describe('a shared board', () => {
  const card = {
    id: 1,
    listId: 1,
    number: 1,
    title: 'Write the brief',
    hasDescription: true,
    coverColor: null,
    coverFileId: null,
    location: null,
    startAt: null,
    dueAt: null,
    completedAt: null,
    labelIds: [5],
    fields: [],
    checklistItems: 1,
    checklistDone: 0,
    position: 100,
  };
  const shared = {
    name: 'Launch plan',
    description: 'What we launch.',
    background: 'ocean',
    hasPicture: false,
    revision: 4,
    lists: [{ id: 1, name: 'To do', color: null, position: 100 }],
    labels: [{ id: 5, name: 'Bug', color: 'red', position: 100 }],
    fields: [],
    cards: [card],
  };
  const show = (over: Parameters<typeof fakeFetch>[0] = {}) => {
    window.history.replaceState(null, '', '/b/secret-key');
    const api = fakeFetch({
      'GET /api/v1/shared-boards/secret-key': json(shared),
      'GET /api/v1/shared-boards/secret-key/cards/1': json({
        card,
        description: 'The **why** of it.',
        checklists: [{ name: 'Steps', items: [{ text: 'Ask', completed: false, dueAt: null }] }],
        pictures: [{ id: 9, name: 'logo.png', previewWidth: 400, previewHeight: 300 }],
        links: [{ name: 'Brief', url: 'https://example.com/brief' }],
      }),
      ...over,
    });
    render(<SharedBoardPage token="secret-key" />);
    return api;
  };

  it('is the board to read, and its cards open', async () => {
    const api = show();
    expect(await screen.findByRole('heading', { name: 'Launch plan' })).toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'To do' });
    expect(within(list).queryByRole('button', { name: /Actions for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a list' })).toBeNull();
    await userEvent.click(within(list).getByRole('link', { name: 'Write the brief' }));
    const dialog = await screen.findByRole('dialog', { name: 'Write the brief' });
    expect(await within(dialog).findByText('why')).toBeInTheDocument();
    expect(within(dialog).getByText('Ask')).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'logo.png' })).toHaveAttribute(
      'src',
      '/api/v1/shared-boards/secret-key/previews/9',
    );
    expect(within(dialog).getByRole('link', { name: 'Brief' })).toHaveAttribute(
      'rel',
      'noopener noreferrer nofollow',
    );
    expect(api.seen.every((each) => each.path.includes('/shared-boards/secret-key'))).toBe(true);
  });

  it('says when the link does not work, and not why', async () => {
    show({ 'GET /api/v1/shared-boards/secret-key': problem(404, 'not-found') });
    expect(await screen.findByText('This link does not work')).toBeInTheDocument();
  });

  it('has the other views, without people in them', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Table' }));
    await screen.findByRole('table', { name: 'Cards' });
    expect(screen.queryByRole('columnheader', { name: 'People' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(await screen.findByText('Labels', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Nobody on it')).toBeNull();
  });
});

describe('an export', () => {
  it('is a download of either kind', async () => {
    await open('Export');
    expect(await screen.findByRole('link', { name: /JSON/ })).toHaveAttribute(
      'href',
      '/api/v1/boards/1/exports/json',
    );
    expect(screen.getByRole('link', { name: /CSV/ })).toHaveAttribute(
      'href',
      '/api/v1/boards/1/exports/csv',
    );
  });
});
