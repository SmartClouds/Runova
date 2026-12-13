import { describe, expect, it } from 'vitest';
import type { RulePart } from './model';
import { addOperator, SEARCH_HINTS, searchWords, workGroups } from './query';
import {
  ACTIONS,
  CONDITIONS,
  defaultPart,
  partText,
  readyRules,
  ruleProblem,
  ruleText,
  SPECS,
  specOf,
  TRIGGERS,
} from './rules';
import { aCard, aContent, aList } from './testing';

const CONTENT = aContent({
  lists: [aList(1, { name: 'To do' }), aList(2, { name: 'Doing' }), aList(3, { name: 'Done' })],
  labels: [{ id: 9, boardId: 1, name: 'Bug', color: 'red', position: 1, revision: 1 }],
  people: [{ userId: 4, displayName: 'Mia', teamRole: 'owner', boardRole: null, access: 'manage' }],
  fields: [
    {
      id: 8,
      boardId: 1,
      name: 'Priority',
      type: 'select',
      options: [{ id: 'hi', name: 'High', color: null }],
      onCard: true,
      position: 1,
      revision: 1,
    },
  ],
  cards: [aCard(30, { title: 'Release list', isTemplate: true })],
});

/** The fields of each part, as `RuleParts.cs` on the server has them. */
const SERVER: Record<string, Record<string, string>> = {
  trigger: {
    'card-created': 'listId?',
    'card-moved': 'listId? fromListId?',
    'card-added': 'listId?',
    'card-completed': '',
    'card-reopened': '',
    'card-archived': '',
    'label-added': 'labelId?',
    'label-removed': 'labelId?',
    'member-added': 'userId?',
    'member-removed': 'userId?',
    'dates-changed': '',
    'checklist-completed': 'text?',
    'comment-added': 'text?',
    'field-changed': 'fieldId value?',
    due: 'minutes',
    schedule: 'unit every? day? minutes timeZone',
    'card-button': 'color?',
    'board-button': 'color?',
  },
  condition: {
    list: 'listId',
    label: 'labelId',
    member: 'userId?',
    due: 'value',
    completed: '',
    checklists: '',
    text: 'text',
    field: 'fieldId value?',
    idle: 'days',
  },
  action: {
    move: 'listId place?',
    complete: '',
    reopen: '',
    archive: '',
    'add-label': 'labelId',
    'remove-label': 'labelId?',
    'add-member': 'userId?',
    'remove-member': 'userId?',
    'set-due': 'days minutes timeZone',
    'clear-due': '',
    'set-cover': 'color?',
    'set-field': 'fieldId value?',
    'add-checklist': 'text items',
    comment: 'text',
    notify: 'text userId?',
    'create-card': 'listId text? cardId? place?',
    'sort-list': 'listId value',
  },
};

describe('the parts of a rule', () => {
  it('are those the server knows, with the same fields', () => {
    for (const [role, parts] of Object.entries(SERVER)) {
      const mine = SPECS[role as keyof typeof SPECS];
      expect(Object.fromEntries(mine.map((spec) => [spec.type, spec.fields]))).toEqual(parts);
    }
    expect([TRIGGERS.length, CONDITIONS.length, ACTIONS.length]).toEqual([18, 9, 17]);
  });

  it('start filled in with what the board has, so a new part is already right', () => {
    for (const role of ['trigger', 'condition', 'action'] as const) {
      for (const spec of SPECS[role]) {
        const part = defaultPart(spec, CONTENT, 'Europe/Berlin');
        expect(part.type).toBe(spec.type);
        // Only words are left to write.
        const missing = spec.fields.split(' ').filter((name) => {
          const value = part[name as keyof RulePart];
          return name && !name.endsWith('?') && (value === undefined || value === null);
        });
        expect(missing.every((name) => ['text', 'items', 'value'].includes(name))).toBe(true);
      }
    }
  });

  it('read as a sentence', () => {
    const say = (role: keyof typeof SPECS, part: RulePart) => partText(role, part, CONTENT);
    expect(say('trigger', { type: 'card-added', listId: 3 })).toBe('a card gets to "Done"');
    expect(say('trigger', { type: 'card-moved', fromListId: 1, listId: 2 })).toBe(
      'a card is moved from "To do" to "Doing"',
    );
    expect(say('trigger', { type: 'card-moved' })).toBe('a card is moved');
    expect(say('trigger', { type: 'due', minutes: -1440 })).toBe('a card is due in 1 day');
    expect(say('trigger', { type: 'due', minutes: 0 })).toBe('a card is due');
    expect(say('trigger', { type: 'due', minutes: 120 })).toBe('a card is 2 hours overdue');
    const at = { minutes: 540, timeZone: 'Europe/Berlin' };
    expect(say('trigger', { type: 'schedule', unit: 'week', day: 1, ...at })).toBe(
      'it is 09:00 every Monday',
    );
    expect(say('trigger', { type: 'schedule', unit: 'month', every: 2, day: 31, ...at })).toBe(
      'it is 09:00 on day 31 of every 2nd month',
    );
    expect(say('trigger', { type: 'schedule', unit: 'weekday', ...at })).toBe(
      'it is 09:00 every weekday',
    );
    expect(say('trigger', { type: 'field-changed', fieldId: 8, value: 'hi' })).toBe(
      '"Priority" is set to "High"',
    );
    expect(say('condition', { type: 'label', labelId: 9, not: true })).toBe(
      'it does not have the label "Bug"',
    );
    expect(say('condition', { type: 'member' })).toBe('someone is on it');
    expect(say('condition', { type: 'member', not: true })).toBe('nobody is on it');
    expect(say('condition', { type: 'idle', days: 7 })).toBe('nothing changed on it for 7 days');
    expect(say('action', { type: 'move', listId: 3, place: 'top' })).toBe(
      'move it to the top of "Done"',
    );
    expect(say('action', { type: 'add-member' })).toBe('put whoever did it on the card');
    expect(say('action', { type: 'set-due', days: 0, ...at })).toBe('make it due today at 09:00');
    expect(say('action', { type: 'set-due', days: 3, ...at })).toBe(
      'make it due in 3 days at 09:00',
    );
    expect(say('action', { type: 'create-card', listId: 1, cardId: 30 })).toBe(
      'make a card from "Release list" in "To do"',
    );
    // What is gone is said, not left blank.
    expect(say('action', { type: 'move', listId: 77 })).toBe('move it to a list that is gone');
  });

  it('make one sentence together', () => {
    expect(
      ruleText(
        {
          trigger: { type: 'card-added', listId: 3 },
          conditions: [
            { type: 'label', labelId: 9 },
            { type: 'completed', not: true },
          ],
          actions: [{ type: 'complete' }, { type: 'clear-due' }, { type: 'archive' }],
        },
        CONTENT,
      ),
    ).toBe(
      'When a card gets to "Done" and it has the label "Bug" and it is not done, mark it as done, take its due date off and archive it.',
    );
  });

  it('know what is still to fill in before the server is asked', () => {
    const archive = [{ type: 'archive' }];
    const when = { type: 'card-completed' };
    expect(ruleProblem({ trigger: when, conditions: [], actions: archive })).toBeNull();
    expect(ruleProblem({ trigger: when, conditions: [], actions: [] })).toMatchObject({
      at: 'actions',
    });
    expect(
      ruleProblem({ trigger: when, conditions: [], actions: [{ type: 'comment', text: ' ' }] }),
    ).toMatchObject({ at: 'actions[0]' });
    // A schedule without a condition would be about every card there is.
    const daily = { type: 'schedule', unit: 'day' as const, minutes: 540, timeZone: 'UTC' };
    expect(ruleProblem({ trigger: daily, conditions: [], actions: archive })).toMatchObject({
      at: 'conditions',
    });
    const sort = [{ type: 'sort-list', listId: 1, value: 'due' }];
    expect(ruleProblem({ trigger: daily, conditions: [], actions: sort })).toBeNull();
  });

  it('come ready-made from the lists a board has', () => {
    const ready = readyRules(CONTENT, 'Europe/Berlin');
    expect(ready.length).toBeGreaterThanOrEqual(5);
    for (const { rule } of ready) expect(ruleProblem(rule)).toBeNull();
    expect(ready[0]?.rule.trigger).toMatchObject({ type: 'card-added', listId: 3 });
    // A board without lists has nothing a list rule could be about.
    for (const { rule } of readyRules(aContent({ lists: [], cards: [] }), 'UTC'))
      expect(JSON.stringify(rule)).not.toContain('listId');
    expect(specOf('action', 'nothing-like-it')).toBeUndefined();
  });
});

describe('a search', () => {
  it('gets an operator at its end, once', () => {
    expect(addOperator('', 'is:open')).toBe('is:open ');
    expect(addOperator('launch ', 'due:week')).toBe('launch due:week ');
    expect(addOperator('launch due:week', 'due:week')).toBe('launch due:week');
    expect(addOperator('launch due:day', 'due:week')).toBe('launch due:week ');
    expect(addOperator('is:open', 'is:starred')).toBe('is:open is:starred ');
    expect(addOperator('is:open', 'is:done')).toBe('is:done ');
    // One that needs a name is left open for it.
    expect(addOperator('launch', 'label:')).toBe('launch label:');
    expect(SEARCH_HINTS.some((hint) => hint.insert === '@me')).toBe(true);
  });

  it('knows the words to mark in what was found', () => {
    expect(searchWords('press "big day" -old label:bug @me #12 due:week')).toEqual([
      'press',
      'big day',
    ]);
  });
});

describe('my work', () => {
  it('is in groups by when it is due', () => {
    const now = new Date(2026, 11, 13, 12).getTime();
    const at = (day: number) => new Date(2026, 11, day, 17).toISOString();
    const hit = (id: number, dueAt: string | null) => ({
      card: aCard(id, { dueAt }),
      boardName: 'Launch',
      background: 'slate',
      listName: 'To do',
      teamId: 7,
      teamName: 'Studio',
    });
    const item = {
      id: 70,
      text: 'Ask',
      dueAt: at(13),
      cardId: 1,
      cardTitle: 'Card',
      cardNumber: 1,
      boardId: 1,
      boardName: 'Launch',
      background: 'slate',
    };
    const groups = workGroups(
      { cards: [hit(1, at(12)), hit(2, at(16)), hit(3, null), hit(4, at(30))], items: [item] },
      now,
    );
    expect(groups.map(({ key, entries }) => [key, entries.length])).toEqual([
      ['overdue', 1],
      ['today', 1],
      ['week', 1],
      ['later', 1],
      ['none', 1],
    ]);
    expect(workGroups({ cards: [], items: [] }, now)).toEqual([]);
  });
});
