import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { activityActor, activityText } from './activity';
import {
  barsThatFit,
  longDayText,
  monthText,
  monthWeeks,
  movedBy,
  movedTo,
  resized,
  rowsOfWeek,
  shortDayText,
  spanOf,
  weekOf,
} from './calendar';
import { datesText, daysFrom, dueState, dueText, fromFields, timeOfDay, toFields } from './due';
import { fieldText } from './fields';
import { type BoardFilter, filterCount, matches, NO_FILTER } from './filter';
import { decodeMentions, encodeMentions, mentionAt, suggestPeople } from './mentions';
import type {
  AssignedItem,
  BoardActivity,
  BoardCard,
  BoardContent,
  CardHit,
  Place,
  RuleDefinition,
} from './model';
import { arranged, inOrder, placeAt, placeBeside, positionAt } from './order';
import { avatar } from './palette';
import { addOperator, removeOperator, searchWords, workGroups } from './query';
import {
  ACTIONS,
  CONDITIONS,
  DUE_CONDITIONS,
  defaultPart,
  PLACEHOLDERS,
  readyRules,
  ruleProblem,
  ruleText,
  SORTS,
  TRIGGERS,
} from './rules';
import { boardStats } from './stats';
import { sortCards } from './table';
import { aBoard, aCard, aContent, aList } from './testing';
import { barsOf, rangeOf, ticksOf } from './timeline';

/**
 * What this folder works out, written to a file the phone's Rust core reads (E144), so the phone
 * shows the same dates, lanes and sentences. The file changes with `vitest -u`, and then the core's
 * own test says what has to change there.
 */
const FILE = '../../../../../packages/protocol/test-vectors/boards-logic-v1.json';
const ZONE = 'Europe/Berlin';
/** A Sunday, at 14:30 where the vectors are. */
const NOW = Date.parse('2026-12-13T13:30:00Z');

/** The time zone is set before the imports, since the files here make their formatters as they load. */
const zone = vi.hoisted(() => {
  const before = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  return before;
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const card = (id: number, over: Partial<BoardCard> = {}): BoardCard => aCard(id, over);

const CONTENT: BoardContent = aContent({
  board: aBoard({ id: 1, name: 'Launch' }),
  lists: [
    aList(1, { name: 'To do', color: null }),
    aList(3, { name: 'Done', position: 900 }),
    aList(2, { name: 'Doing', position: 200, color: 'purple', wipLimit: 2 }),
    aList(4, { name: 'Old', position: 50, archivedAt: '2026-12-01T09:00:00Z' }),
  ],
  labels: [
    { id: 11, boardId: 1, name: 'Design', color: 'purple', position: 200, revision: 1 },
    { id: 12, boardId: 1, name: '', color: 'red', position: 100, revision: 1 },
  ],
  fields: [
    {
      id: 21,
      boardId: 1,
      name: 'Priority',
      type: 'select',
      options: [
        { id: 'h', name: 'High', color: 'red' },
        { id: 'l', name: 'Low', color: null },
      ],
      onCard: true,
      position: 100,
      revision: 1,
    },
    {
      id: 22,
      boardId: 1,
      name: 'Hours',
      type: 'number',
      options: [],
      onCard: false,
      position: 200,
      revision: 1,
    },
    {
      id: 23,
      boardId: 1,
      name: 'Signed',
      type: 'checkbox',
      options: [],
      onCard: true,
      position: 300,
      revision: 1,
    },
  ],
  people: [
    { userId: 5, displayName: 'Mia Larsen', teamRole: 'owner', boardRole: null, access: 'manage' },
    { userId: 6, displayName: 'Kai', teamRole: 'member', boardRole: null, access: 'write' },
    { userId: 7, displayName: 'Mia', teamRole: 'viewer', boardRole: null, access: 'read' },
  ],
  cards: [
    card(31, {
      title: 'Write the post',
      dueAt: '2026-12-12T16:00:00Z',
      labelIds: [11, 12],
      memberIds: [5],
      fields: [
        { fieldId: 21, value: 'l' },
        { fieldId: 22, value: '10' },
      ],
    }),
    card(32, {
      title: 'Café menu #2',
      startAt: '2026-12-14T08:00:00Z',
      dueAt: '2026-12-17T16:00:00Z',
      memberIds: [5, 6],
      fields: [
        { fieldId: 21, value: 'h' },
        { fieldId: 22, value: '9' },
      ],
      checklistItems: 4,
      checklistDone: 1,
    }),
    card(33, {
      title: 'Card 10',
      listId: 2,
      dueAt: '2026-12-14T11:00:00Z',
      labelIds: [12],
      updatedAt: '2026-12-11T09:00:00Z',
    }),
    card(34, { title: 'card 9', listId: 2, startAt: '2026-12-20T08:00:00Z', position: 3400 }),
    card(35, {
      title: 'Ship it',
      listId: 3,
      dueAt: '2026-12-01T09:00:00Z',
      completedAt: '2026-12-09T10:00:00Z',
      memberIds: [6],
    }),
    card(36, { title: 'Template', isTemplate: true, listId: 3 }),
    // Over the night the clocks go forward in March.
    card(37, {
      title: 'Spring',
      listId: 2,
      startAt: '2027-03-27T22:00:00Z',
      dueAt: '2027-03-29T07:30:00Z',
    }),
    card(38, { title: 'Nothing yet', position: 10 }),
  ],
});

const ids = (cards: readonly BoardCard[]) => cards.map((each) => each.id);

function dates() {
  const isos = [
    '2026-12-13T22:59:00Z',
    '2026-12-13T23:30:00Z',
    '2026-12-12T22:00:00Z',
    '2026-12-13T13:29:59Z',
    '2026-12-18T09:00:00Z',
    '2026-12-19T23:30:00Z',
    '2026-12-24T17:00:00Z',
    '2027-01-02T08:05:00Z',
    '2026-03-29T01:30:00Z',
    '2025-07-01T10:00:00Z',
  ];
  return {
    each: isos.map((iso) => ({
      iso,
      days: daysFrom(iso, NOW),
      text: dueText(iso, NOW),
      state: dueState({ dueAt: iso, completedAt: null }, NOW),
      fields: toFields(iso),
    })),
    spans: CONTENT.cards.map((each) => ({ id: each.id, text: datesText(each, NOW) })),
    fromFields: [
      ['2026-12-24', '17:00'],
      ['2027-03-28', '02:30'],
      ['2026-07-01', ''],
      ['nonsense', '10:00'],
    ].map(([date = '', time = '']) => ({ date, time, iso: fromFields(date, time) })),
    timeOfDay: [0, 65, 540, 1439].map((minutes) => ({ minutes, text: timeOfDay(minutes) })),
  };
}

function order() {
  const rows = [
    { id: 1, position: 100 },
    { id: 3, position: 300 },
    { id: 2, position: 100 },
  ];
  const places: { place: Place; movingId?: number }[] = [
    { place: {} },
    { place: { place: 'top' } },
    { place: { afterId: 1 } },
    { place: { afterId: 2 } },
    { place: { afterId: 9 } },
    { place: { afterId: 1 }, movingId: 2 },
    { place: { place: 'top' }, movingId: 1 },
  ];
  return {
    rows,
    inOrder: inOrder(rows).map((row) => row.id),
    positionAt: places.map((each) => ({
      ...each,
      position: positionAt(rows, each.place, each.movingId),
    })),
    empty: positionAt([], {}),
    placeAt: [0, 1, 2, 3].map((index) => ({ index, place: placeAt(rows, index) })),
    placeBeside: [
      [1, 2, 'after'],
      [1, 2, 'before'],
      [3, 1, 'before'],
      [2, 2, 'after'],
    ].map(([movingId, targetId, edge]) => ({
      movingId,
      targetId,
      edge,
      place: placeBeside(rows, movingId as number, targetId as number, edge as 'before' | 'after'),
    })),
    arranged: [[3, 2, 1], [20, 99, 10], [2], []].map((wanted) => {
      const all = [1, 10, 2, 20, 3];
      return {
        all,
        wanted,
        order: arranged(
          all.map((id) => ({ id })),
          wanted,
        ).map((row) => row.id),
      };
    }),
  };
}

function filters() {
  const all: Partial<BoardFilter>[] = [
    {},
    { text: 'cafe' },
    { text: '#33' },
    { text: 'the POST' },
    { labelIds: [11] },
    { labelIds: [11, 12] },
    { memberIds: [0] },
    { memberIds: [0, 6] },
    { due: 'overdue' },
    { due: 'day' },
    { due: 'week' },
    { due: 'month' },
    { due: 'none' },
    { done: 'open' },
    { done: 'done' },
    { done: 'open', due: 'week', memberIds: [5] },
  ];
  return all.map((part) => {
    const filter = { ...NO_FILTER, ...part };
    return {
      filter,
      count: filterCount(filter),
      ids: ids(CONTENT.cards.filter((each) => matches(each, filter, NOW))),
    };
  });
}

function search() {
  return {
    add: [
      ['post', '@me'],
      ['post is:open', 'is:done'],
      ['due:week "to do"', 'due:none'],
      ['post', 'label:'],
      ['@me', '@me'],
    ].map(([query = '', operator = '']) => ({
      query,
      operator,
      result: addOperator(query, operator),
    })),
    remove: [
      ['post is:open now', 'is:open'],
      ['a "b c" d', '"b c"'],
    ].map(([query = '', operator = '']) => ({
      query,
      operator,
      result: removeOperator(query, operator),
    })),
    words: ['post is:open "the plan"', '-old #12 @me new', 'label:x list:"to do" board:a'].map(
      (query) => ({ query, words: searchWords(query) }),
    ),
  };
}

function work() {
  const hit = (each: BoardCard): CardHit => ({
    card: each,
    boardName: 'Launch',
    background: 'slate',
    listName: 'To do',
    teamId: 7,
    teamName: 'Studio',
  });
  const item = (id: number, dueAt: string | null): AssignedItem => ({
    id,
    text: `Item ${id}`,
    dueAt,
    cardId: 31,
    cardTitle: 'Write the post',
    cardNumber: 31,
    boardId: 1,
    boardName: 'Launch',
    background: 'slate',
  });
  const assigned = {
    cards: CONTENT.cards.filter((each) => !each.completedAt && !each.isTemplate).map(hit),
    items: [item(1, null), item(2, '2026-12-13T20:00:00Z'), item(3, '2026-12-13T09:00:00Z')],
  };
  return {
    assigned,
    groups: workGroups(assigned, NOW).map((group) => ({
      key: group.key,
      label: group.label,
      entries: group.entries.map((entry) =>
        entry.kind === 'card' ? `card ${entry.hit.card.id}` : `item ${entry.item.id}`,
      ),
    })),
  };
}

function calendar() {
  const day = 20_800;
  const december = monthWeeks(2026, 12);
  const change = (id: number) => CONTENT.cards.find((each) => each.id === id) as BoardCard;
  return {
    week: { day, monday: weekOf(day), sunday: weekOf(day, 0) },
    months: [
      { year: 2026, month: 12, first: 1, weeks: december },
      { year: 2027, month: 2, first: 1, weeks: monthWeeks(2027, 2) },
      { year: 2026, month: 2, first: 0, weeks: monthWeeks(2026, 2, 0) },
    ],
    texts: { day, month: monthText(day), long: longDayText(day), short: shortDayText(day) },
    spans: CONTENT.cards.map((each) => ({ id: each.id, span: spanOf(each) })),
    moved: [31, 32, 34, 37, 38].flatMap((id) =>
      [-1, 0, 2].map((days) => ({ id, days, change: movedBy(change(id), days) })),
    ),
    put: [31, 32, 34, 37, 38].map((id) => ({ id, day, change: movedTo(change(id), day) })),
    resized: [31, 32, 34, 37, 38].flatMap((id) =>
      (['start', 'end'] as const).flatMap((end) =>
        [20_799, 20_804].map((to) => ({ id, end, day: to, change: resized(change(id), end, to) })),
      ),
    ),
    bars: december.map((week) => {
      const bars = rowsOfWeek(CONTENT.cards, week);
      const plain = (all: typeof bars) =>
        all.map(({ card: on, ...bar }) => ({ id: on.id, ...bar }));
      return { week: week[0], bars: plain(bars), fit: plain(barsThatFit(bars, 2)) };
    }),
  };
}

function timeline() {
  const range = rangeOf(CONTENT.cards, NOW);
  return {
    range,
    lanes: (['list', 'person', 'label'] as const).map((by) => ({
      by,
      lanes: barsOf(CONTENT, CONTENT.cards, by, () => 2).map((lane) => ({
        ...lane,
        bars: lane.bars.map(({ card: on, ...bar }) => ({ id: on.id, ...bar })),
      })),
    })),
    ticks: (['days', 'weeks', 'months'] as const).map((scale) => ({
      scale,
      ...ticksOf({ from: 20_790, to: 20_830 }, scale),
    })),
  };
}

const table = () =>
  (
    [
      'board',
      'number',
      'title',
      'list',
      'labels',
      'people',
      'start',
      'due',
      'progress',
      'updated',
      'field:21',
      'field:22',
    ] as const
  ).flatMap((by) =>
    [false, true].map((down) => ({
      by,
      down,
      ids: ids(sortCards(CONTENT, CONTENT.cards, { by, down })),
    })),
  );

function fields() {
  const [priority, hours, signed] = CONTENT.fields;
  const date = { type: 'date' as const, options: [] };
  return [
    [priority, 'h'],
    [priority, 'gone'],
    [hours, '10'],
    [signed, 'true'],
    [signed, 'false'],
    [date, '2026-12-24'],
    [date, 'nonsense'],
  ].map(([field, value]) => {
    const of = field as BoardContent['fields'][number];
    return {
      type: of.type,
      options: of.options,
      value,
      text: fieldText(of, value as string),
    };
  });
}

const entry = (
  action: string,
  details: Record<string, unknown> | null,
  over: Partial<BoardActivity> = {},
): BoardActivity => ({
  id: 1,
  cardId: 31,
  actorId: 5,
  actorName: 'Mia',
  rule: null,
  action,
  at: '2026-12-13T10:00:00Z',
  details,
  ...over,
});

const C = { card: 'Write the post' };
const ACTIVITIES: BoardActivity[] = [
  entry('board-created', null),
  entry('board-updated', { fields: ['name'], name: 'New' }),
  entry('board-updated', { fields: ['visibility'], visibility: 'private' }),
  entry('board-updated', { fields: ['visibility'], visibility: 'team' }),
  entry('board-updated', { fields: ['description', 'background'] }),
  entry('board-updated', {}),
  entry('board-closed', null),
  entry('board-reopened', null),
  entry('board-claimed', null),
  entry('board-templated', { isTemplate: true }),
  entry('board-templated', { isTemplate: false }),
  entry('board-copied', null),
  entry('board-imported', null),
  entry('board-shared', null),
  entry('board-unshared', null),
  entry('member-set', { name: 'Kai', role: 'admin' }),
  entry('member-set', { name: 'Kai', role: 'viewer' }),
  entry('member-removed', { name: 'Kai' }),
  entry('list-created', { list: 'To do' }),
  entry('list-updated', { list: 'To do', was: 'Todo' }),
  entry('list-updated', { list: 'To do' }),
  entry('list-moved', { list: 'To do', toAnotherBoard: true }),
  entry('list-moved', { list: 'To do', fromBoard: 'Old' }),
  entry('list-moved', { list: 'To do' }),
  entry('list-copied', { from: 'To do', cards: 1 }),
  entry('list-copied', { from: 'To do', cards: 3 }),
  entry('list-sorted', { list: 'To do' }),
  entry('list-archived', { list: 'To do' }),
  entry('list-restored', { list: 'To do' }),
  entry('list-deleted', { list: 'To do' }),
  entry('cards-moved', { cards: 2, from: 'To do', to: 'Done' }),
  entry('cards-archived', { cards: 1, list: 'Done' }),
  entry('card-created', { ...C, list: 'To do' }),
  entry('card-created', C),
  entry('card-updated', { ...C, was: 'Write' }),
  entry('card-updated', { ...C, description: true }),
  entry('card-updated', C),
  entry('card-moved', { ...C, toAnotherBoard: true }),
  entry('card-moved', { ...C, fromAnotherBoard: true }),
  entry('card-moved', { ...C, from: 'To do', to: 'Done' }),
  entry('card-copied', { ...C, from: 'Old' }),
  entry('card-copied', C),
  entry('card-archived', C),
  entry('card-restored', C),
  entry('card-deleted', C),
  entry('card-completed', C),
  entry('card-reopened', C),
  entry('card-dates-changed', { ...C, dueAt: '2026-12-24T17:00:00Z' }),
  entry('card-dates-changed', C),
  entry('card-assigned', { ...C, name: 'Kai' }),
  entry('card-unassigned', { ...C, name: 'Kai' }),
  entry('card-labelled', { ...C, label: 'Design', color: 'purple' }),
  entry('card-unlabelled', { ...C, label: '', color: 'red' }),
  entry('card-repeated', C),
  entry('checklist-added', { ...C, checklist: 'Steps' }),
  entry('checklist-removed', { ...C, checklist: 'Steps' }),
  entry('item-completed', { ...C, item: 'One' }),
  entry('item-reopened', { ...C, item: 'One' }),
  entry('comment-added', C),
  entry('comment-deleted', C),
  entry('file-added', { ...C, file: 'a.png' }),
  entry('link-added', { ...C, link: 'Brief' }),
  entry('attachment-removed', { ...C, name: 'a.png' }),
  entry('field-created', { field: 'Hours' }),
  entry('field-deleted', { field: 'Hours' }),
  entry('field-set', { ...C, field: 'Hours', value: null }),
  entry('field-set', { ...C, field: 'Hours', value: '4' }),
  entry('rule-created', { rule: 'Tidy' }),
  entry('rule-updated', { rule: 'Tidy', enabled: false }),
  entry('rule-updated', { rule: 'Tidy' }),
  entry('rule-deleted', { rule: 'Tidy' }),
  entry('card-related', C),
  entry('card-unrelated', C),
  entry('something-new-happened', C),
  entry('card-archived', C, { rule: 'Tidy' }),
  entry('card-archived', C, { actorId: null, actorName: null }),
  entry('card-archived', C, { actorName: null }),
];

const activity = () =>
  ACTIVITIES.map((each) => ({
    entry: each,
    actor: activityActor(each),
    text: activityText(each),
    here: activityText(each, true),
  }));

function mentions() {
  const people = CONTENT.people;
  return {
    encode: [
      'Hi @Mia Larsen, and @kai!',
      '@Mia can you? mail me@kai.com',
      '@everyone look, @Nobody not',
      'No names',
    ].map((text) => ({ text, encoded: encodeMentions(text, people) })),
    decode: ['Hi @[Mia Larsen](user:5) and @[Everyone](user:all)', '[a](user:5)'].map((text) => ({
      text,
      decoded: decodeMentions(text),
    })),
    at: ['Hi @mi', 'Hi @', 'me@kai', '@Mia Lar', '@mia '].map((text) => ({
      text,
      at: mentionAt(text, text.length),
    })),
    suggest: ['mi', 'la', 'x', ''].map((query) => ({
      query,
      ids: suggestPeople(people, query).map((person) => person.userId),
    })),
  };
}

const rule = (over: Partial<RuleDefinition>): RuleDefinition => ({
  trigger: { type: 'card-added' },
  conditions: [],
  actions: [{ type: 'complete' }],
  ...over,
});

function rules() {
  const texts: RuleDefinition[] = [
    ...TRIGGERS.map((each) =>
      rule({ trigger: defaultPart(each, CONTENT, ZONE), conditions: [{ type: 'completed' }] }),
    ),
    ...CONDITIONS.flatMap((each) => [
      rule({ conditions: [defaultPart(each, CONTENT, ZONE)] }),
      rule({ conditions: [{ ...defaultPart(each, CONTENT, ZONE), not: true }] }),
    ]),
    ...ACTIONS.map((each) => rule({ actions: [defaultPart(each, CONTENT, ZONE)] })),
    rule({ trigger: { type: 'card-moved', listId: 3, fromListId: 1 } }),
    rule({ trigger: { type: 'card-added', listId: 99 } }),
    rule({ trigger: { type: 'label-added', labelId: 12 } }),
    rule({ trigger: { type: 'label-removed', labelId: 99 } }),
    rule({ trigger: { type: 'member-added', userId: 6 } }),
    rule({ trigger: { type: 'checklist-completed', text: ' QA ' } }),
    rule({ trigger: { type: 'comment-added', text: 'ok' } }),
    rule({ trigger: { type: 'field-changed', fieldId: 21, value: 'h' } }),
    rule({ trigger: { type: 'field-changed', fieldId: 23, value: 'true' } }),
    rule({ trigger: { type: 'due', minutes: 0 } }),
    rule({ trigger: { type: 'due', minutes: 120 } }),
    rule({ trigger: { type: 'due', minutes: -10_080 } }),
    rule({ trigger: { type: 'schedule', unit: 'weekday', minutes: 420 } }),
    rule({ trigger: { type: 'schedule', unit: 'month', day: 3, every: 2, minutes: 420 } }),
    rule({ trigger: { type: 'schedule', unit: 'day', every: 3, minutes: 420 } }),
    rule({ trigger: { type: 'schedule', unit: 'week', day: 5, every: 22, minutes: 420 } }),
    rule({
      conditions: [
        { type: 'member', userId: 99 },
        { type: 'text', text: 'urgent' },
      ],
    }),
    rule({ conditions: [{ type: 'field', fieldId: 21, value: 'h' }] }),
    rule({ conditions: [{ type: 'field', fieldId: 23, value: 'false' }] }),
    rule({
      actions: [
        { type: 'move', listId: 3, place: 'top' },
        { type: 'set-due', days: 0, minutes: 1020 },
        { type: 'set-cover', color: 'red' },
        { type: 'set-field', fieldId: 21, value: 'l' },
        { type: 'set-field', fieldId: 23, value: 'true' },
        { type: 'comment', text: 'All done!' },
      ],
    }),
    rule({ actions: [{ type: 'set-due', days: 4, minutes: 1020 }] }),
    rule({ actions: [{ type: 'create-card', listId: 1, cardId: 36, place: 'top' }] }),
    rule({ actions: [{ type: 'create-card', listId: 1, cardId: 99 }] }),
    rule({ actions: [{ type: 'notify', text: 'Look.', userId: 6 }] }),
    rule({ actions: [{ type: 'from-the-future' }] }),
    rule({ actions: [] }),
    rule({ trigger: { type: 'board-button' } }),
    rule({
      trigger: { type: 'board-button' },
      actions: [{ type: 'sort-list', listId: 1, value: 'due' }],
    }),
  ];
  return {
    specs: { trigger: TRIGGERS, condition: CONDITIONS, action: ACTIONS },
    sorts: SORTS,
    dues: DUE_CONDITIONS,
    placeholders: PLACEHOLDERS,
    defaults: [
      ...TRIGGERS.map((each) => ({ role: 'trigger', part: defaultPart(each, CONTENT, ZONE) })),
      ...CONDITIONS.map((each) => ({ role: 'condition', part: defaultPart(each, CONTENT, ZONE) })),
      ...ACTIONS.map((each) => ({ role: 'action', part: defaultPart(each, CONTENT, ZONE) })),
    ],
    texts: texts.map((each) => ({
      rule: each,
      text: ruleText(each, CONTENT),
      problem: ruleProblem(each),
    })),
    ready: readyRules(CONTENT, ZONE),
  };
}

const avatars = () =>
  [
    [5, 'Mia Larsen'],
    [6, 'kai'],
    [12, '  Ana Maria de la Cruz '],
    [-21, ''],
    [8, '李 小龙'],
  ].map(([userId, name]) => {
    const { initials, color } = avatar(userId as number, name as string);
    return { userId, name, initials, color: color.name };
  });

describe('the vectors the phone reads', () => {
  it('are what this folder works out today', async () => {
    const vectors = {
      about: 'Written by apps/desktop/src/shared/boards/vectors.test.ts. Do not edit by hand.',
      zone: ZONE,
      now: new Date(NOW).toISOString(),
      content: CONTENT,
      dates: dates(),
      order: order(),
      filters: filters(),
      search: search(),
      work: work(),
      calendar: calendar(),
      timeline: timeline(),
      stats: boardStats(CONTENT, CONTENT.cards, NOW),
      table: table(),
      fields: fields(),
      activity: activity(),
      mentions: mentions(),
      rules: rules(),
      avatars: avatars(),
    };
    await expect(`${JSON.stringify(vectors, null, 1)}\n`).toMatchFileSnapshot(FILE);
  });

  it('were made in the time zone they say', () => {
    const { dates: all } = JSON.parse(readFileSync(join(__dirname, FILE), 'utf-8'));
    expect(all.each[0]).toMatchObject({
      text: 'Today 23:59',
      fields: { date: '2026-12-13', time: '23:59' },
    });
  });
});
