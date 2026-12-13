import { describe, expect, it } from 'vitest';
import {
  barsThatFit,
  dayNumber,
  dayOf,
  dayParts,
  monthWeeks,
  movedBy,
  movedTo,
  resized,
  rowsOfWeek,
  spanOf,
  weekOf,
} from './calendar';
import { boardStats } from './stats';
import { sortCards } from './table';
import { aCard, aContent, aList } from './testing';
import { barsOf, rangeOf, ticksOf } from './timeline';

const local = (year: number, month: number, day: number, hour = 12): string =>
  new Date(year, month - 1, day, hour).toISOString();
const NOW = Date.parse(local(2026, 12, 13));
const TODAY = dayNumber(2026, 12, 13);

describe('days', () => {
  it('counts whole days by the calendar where the person is', () => {
    expect(dayOf(local(2026, 12, 13, 0))).toBe(TODAY);
    expect(dayOf(local(2026, 12, 13, 23))).toBe(TODAY);
    expect(dayOf(local(2027, 1, 1))).toBe(TODAY + 19);
    expect(dayParts(TODAY)).toEqual({ year: 2026, month: 12, day: 13, weekday: 0 });
  });

  it('lays a month out in whole weeks from Monday', () => {
    const weeks = monthWeeks(2026, 12);
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(dayParts(weeks[0]?.[0] ?? 0)).toMatchObject({ month: 11, day: 30, weekday: 1 });
    expect(monthWeeks(2026, 2, 0)[0]?.[0]).toBe(dayNumber(2026, 2, 1));
    expect(monthWeeks(2027, 2)).toHaveLength(4);
    expect(weekOf(TODAY)[0]).toBe(TODAY - 6);
  });
});

describe('a card on days', () => {
  it('is a span from its start to its due date', () => {
    const start = local(2026, 12, 10);
    const due = local(2026, 12, 12);
    expect(spanOf(aCard(1))).toBeNull();
    expect(spanOf(aCard(1, { dueAt: due }))).toEqual({ from: TODAY - 1, to: TODAY - 1 });
    expect(spanOf(aCard(1, { startAt: start }))).toEqual({ from: TODAY - 3, to: TODAY - 3 });
    expect(spanOf(aCard(1, { startAt: start, dueAt: due }))).toEqual({
      from: TODAY - 3,
      to: TODAY - 1,
    });
    // A start after the due date is a slip of the hand, not a span that runs backwards.
    expect(spanOf(aCard(1, { startAt: due, dueAt: start }))).toEqual({
      from: TODAY - 3,
      to: TODAY - 3,
    });
  });

  it('moves with its hour and its length', () => {
    const card = aCard(1, { startAt: local(2026, 3, 27, 9), dueAt: local(2026, 3, 28, 17) });
    // Summer time starts in between in much of the world.
    expect(movedTo(card, dayNumber(2026, 3, 30))).toEqual({
      startAt: local(2026, 3, 30, 9),
      dueAt: local(2026, 3, 31, 17),
    });
    expect(movedBy(card, 3)).toEqual(movedTo(card, dayNumber(2026, 3, 30)));
    expect(movedTo(card, dayNumber(2026, 3, 27))).toBeNull();
  });

  it('gets a due date in the afternoon when it had none', () => {
    expect(movedTo(aCard(1), TODAY)).toEqual({ dueAt: local(2026, 12, 13, 17) });
    expect(movedTo(aCard(1, { startAt: local(2026, 12, 1, 8) }), TODAY)).toEqual({
      startAt: local(2026, 12, 13, 8),
    });
  });

  it('is stretched at either end, and never inside out', () => {
    const card = aCard(1, { startAt: local(2026, 12, 10, 9), dueAt: local(2026, 12, 12, 17) });
    expect(resized(card, 'end', TODAY + 2)).toEqual({ dueAt: local(2026, 12, 15, 17) });
    expect(resized(card, 'start', TODAY - 5)).toEqual({ startAt: local(2026, 12, 8, 9) });
    expect(resized(card, 'end', TODAY - 9)).toEqual({ dueAt: local(2026, 12, 10, 17) });
    expect(resized(card, 'start', TODAY + 9)).toEqual({ startAt: local(2026, 12, 12, 9) });
    expect(resized(card, 'end', TODAY - 1)).toBeNull();
    // One day only: pulling the front of it gives it a start.
    expect(resized(aCard(1, { dueAt: local(2026, 12, 12, 17) }), 'start', TODAY - 4)).toEqual({
      startAt: local(2026, 12, 9, 9),
    });
  });

  it('fills a week in rows where nothing lies over another', () => {
    const week = weekOf(TODAY);
    const monday = week[0] ?? 0;
    const at = (from: number, to: number) => ({
      startAt: local(2026, 12, 7 + from),
      dueAt: local(2026, 12, 7 + to),
    });
    const rows = rowsOfWeek(
      [aCard(1, at(2, 2)), aCard(2, at(-3, 1)), aCard(3, at(1, 9)), aCard(4), aCard(5, at(20, 21))],
      week,
    );
    expect(rows).toEqual([
      expect.objectContaining({ row: 0, from: 0, to: 1, starts: false, ends: true }),
      expect.objectContaining({ row: 1, from: 1, to: 6, starts: true, ends: false }),
      expect.objectContaining({ row: 0, from: 2, to: 2, starts: true, ends: true }),
    ]);
    expect(rows.map((each) => each.card.id)).toEqual([2, 3, 1]);
    expect(monday).toBe(TODAY - 6);
  });

  it('hides a card only on the days that have too many', () => {
    const bar = (id: number, row: number, from: number, to = from) => ({
      card: aCard(id),
      row,
      from,
      to,
      starts: true,
      ends: true,
    });
    const ids = (room: number, ...bars: ReturnType<typeof bar>[]) =>
      barsThatFit(bars, room).map((each) => each.card.id);
    const full = [bar(1, 0, 0, 3), bar(2, 1, 0), bar(3, 1, 2), bar(4, 2, 2)];
    expect(ids(3, ...full)).toEqual([1, 2, 3, 4]);
    // The third day needs its last line for "more", and the first has the room.
    expect(ids(2, ...full)).toEqual([1, 2]);
    expect(ids(1, ...full)).toEqual([]);
  });
});

describe('the timeline', () => {
  const cards = [
    aCard(1, { listId: 2, startAt: local(2026, 12, 1), dueAt: local(2026, 12, 20) }),
    aCard(2, { listId: 1, dueAt: local(2026, 12, 15), memberIds: [4, 5], labelIds: [9] }),
    aCard(3, { listId: 1 }),
  ];
  const content = aContent({
    cards,
    lists: [aList(1), aList(2), aList(3)],
    labels: [{ id: 9, boardId: 1, name: 'Bug', color: 'red', position: 1, revision: 1 }],
    people: [
      { userId: 4, displayName: 'Mia', teamRole: 'owner', boardRole: null, access: 'manage' },
      { userId: 5, displayName: 'Kai', teamRole: 'member', boardRole: null, access: 'write' },
    ],
  });

  it('puts the bars in lanes by list, person or label, and leaves out what has no date', () => {
    expect(barsOf(content, cards, 'list').map(({ id, bars }) => [id, bars.length])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    const people = barsOf(content, cards, 'person');
    expect(people.map(({ name, bars }) => [name, bars.map((bar) => bar.card.id)])).toEqual([
      ['Mia', [2]],
      ['Kai', [2]],
      ['Nobody', [1]],
    ]);
    expect(barsOf(content, cards, 'label').map(({ name }) => name)).toEqual(['Bug', 'No label']);
  });

  it('leaves room after a bar for what is written beside it', () => {
    const near = [
      aCard(1, { dueAt: local(2026, 12, 1) }),
      aCard(2, { dueAt: local(2026, 12, 4) }),
      aCard(3, { dueAt: local(2026, 12, 9) }),
    ];
    const rows = (...more: [] | [() => number]) =>
      barsOf(aContent({ lists: [aList(1)], cards: near }), near, 'list', ...more)[0]?.bars.map(
        (bar) => [bar.row, bar.to - bar.from],
      );
    expect(rows()).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(rows(() => 5)).toEqual([
      [0, 0],
      [1, 0],
      [0, 0],
    ]);
  });

  it('reaches past its cards and always has today', () => {
    const range = rangeOf(cards, NOW);
    expect(range.from).toBeLessThan(dayNumber(2026, 12, 1));
    expect(range.to).toBeGreaterThan(dayNumber(2026, 12, 20));
    const empty = rangeOf([], NOW);
    expect(empty.from).toBeLessThan(TODAY);
    expect(empty.to).toBeGreaterThan(TODAY);
    // A card dated 1990 by mistake does not make the timeline 13,000 days long.
    const far = rangeOf([aCard(1, { dueAt: local(1990, 1, 1) })], NOW);
    expect(far.to - far.from).toBeLessThanOrEqual(1100);
    expect(far.from).toBeLessThanOrEqual(TODAY);
  });

  it('marks months, and days or weeks under them', () => {
    const range = { from: dayNumber(2026, 11, 28), to: dayNumber(2026, 12, 14) };
    const days = ticksOf(range, 'days');
    expect(days.months.map(({ label, days: count }) => [label, count])).toEqual([
      ['November 2026', 3],
      ['December 2026', 14],
    ]);
    expect(days.ticks).toHaveLength(17);
    expect(ticksOf(range, 'weeks').ticks.map((tick) => tick.day)).toEqual([
      dayNumber(2026, 11, 30),
      dayNumber(2026, 12, 7),
      dayNumber(2026, 12, 14),
    ]);
  });
});

describe('the table', () => {
  const field = {
    id: 7,
    boardId: 1,
    name: 'Points',
    type: 'number' as const,
    options: [],
    onCard: true,
    position: 1,
    revision: 1,
  };
  const choice = {
    ...field,
    id: 8,
    name: 'Priority',
    type: 'select' as const,
    options: [
      { id: 'hi', name: 'High', color: null },
      { id: 'lo', name: 'Low', color: null },
    ],
  };
  const content = aContent({
    fields: [field, choice],
    cards: [
      aCard(1, {
        title: 'b 10',
        listId: 2,
        fields: [
          { fieldId: 7, value: '10' },
          { fieldId: 8, value: 'lo' },
        ],
      }),
      aCard(2, { title: 'a', dueAt: local(2026, 12, 20), fields: [{ fieldId: 7, value: '9' }] }),
      aCard(3, { title: 'b 2', fields: [{ fieldId: 8, value: 'hi' }] }),
    ],
  });
  const ids = (by: Parameters<typeof sortCards>[2]['by'], down = false) =>
    sortCards(content, content.cards, { by, down }).map((card) => card.id);

  it('sorts by any column, and keeps what is empty at the end either way', () => {
    expect(ids('title')).toEqual([2, 3, 1]);
    expect(ids('title', true)).toEqual([1, 3, 2]);
    expect(ids('list')).toEqual([2, 3, 1]);
    expect(ids('due')).toEqual([2, 3, 1]);
    expect(ids('field:7')).toEqual([2, 1, 3]);
    expect(ids('field:7', true)).toEqual([1, 2, 3]);
    // By the order the choices have, which is the one that means something.
    expect(ids('field:8')).toEqual([3, 1, 2]);
  });

  it('is in the order of the board when nothing was picked, or the field is gone', () => {
    expect(ids('board')).toEqual([2, 3, 1]);
    expect(ids('field:99')).toEqual([2, 3, 1]);
  });
});

describe('the numbers', () => {
  it('are those of the cards it was given', () => {
    const cards = [
      aCard(1, { memberIds: [4], dueAt: local(2026, 12, 1), labelIds: [9] }),
      aCard(2, { memberIds: [4, 5], completedAt: local(2026, 12, 12), dueAt: local(2026, 12, 1) }),
      aCard(3, { listId: 2, dueAt: local(2026, 12, 16) }),
      aCard(4, { listId: 2, completedAt: local(2026, 12, 2) }),
      aCard(5, { listId: 2, isTemplate: true }),
    ];
    const content = aContent({
      cards,
      labels: [{ id: 9, boardId: 1, name: 'Bug', color: 'red', position: 1, revision: 1 }],
      people: [
        { userId: 4, displayName: 'Mia', teamRole: 'owner', boardRole: null, access: 'manage' },
        { userId: 5, displayName: 'Kai', teamRole: 'member', boardRole: null, access: 'write' },
      ],
    });
    const stats = boardStats(content, cards, NOW);
    expect(stats).toMatchObject({ total: 4, done: 2, open: 2, overdue: 1, thisWeek: 1, noDate: 0 });
    expect(stats.lists.map(({ open, done }) => [open, done])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(stats.people.map(({ name, open, overdue }) => [name, open, overdue])).toEqual([
      ['Mia', 1, 1],
      ['Nobody', 1, 0],
    ]);
    expect(stats.labels.map(({ name, open }) => [name, open])).toEqual([
      ['Bug', 1],
      ['No label', 1],
    ]);
    expect(stats.weeks).toHaveLength(8);
    expect(stats.weeks.at(-1)).toEqual({ from: TODAY - 6, done: 1 });
    expect(stats.weeks.at(-2)).toEqual({ from: TODAY - 13, done: 1 });
  });
});
