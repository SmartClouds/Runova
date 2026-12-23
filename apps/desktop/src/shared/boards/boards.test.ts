import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { activityActor, activityText, KNOWN_ACTIONS } from './activity';
import { datesText, dayText, dueState, fromFields, toFields } from './due';
import { fieldText } from './fields';
import { filterCount, filterFromQuery, filterToQuery, matches, NO_FILTER, NOBODY } from './filter';
import {
  decodeMentions,
  encodeMentions,
  mentionAt,
  mentionsToMarkdown,
  suggestPeople,
} from './mentions';
import { type BoardActivity, type BoardFieldType, problemText } from './model';
import { arranged, moved, placeAt, placeBeside, positionAt, STEP } from './order';
import { avatar, BACKGROUNDS, background, LABEL_COLORS, labelColor } from './palette';
import { aCard, aProblem } from './testing';

const CORE = join(__dirname, '../../../../website/api/src/Runova.Website.Core/Boards');
const rows = [
  { id: 1, position: 100 },
  { id: 2, position: 200 },
  { id: 3, position: 300 },
];

/** Noon today, where the test runs, so a day either way is never in doubt. */
const now = new Date(2026, 11, 16, 12).getTime();
const at = (days: number, hour = 12): string => new Date(2026, 11, 16 + days, hour).toISOString();

describe('order', () => {
  it('finds the position for a place as the server does', () => {
    expect(positionAt([], {})).toBe(STEP);
    expect(positionAt(rows, {})).toBe(300 + STEP);
    expect(positionAt(rows, { place: 'top' })).toBe(50);
    expect(positionAt(rows, { afterId: 1 })).toBe(150);
    expect(positionAt(rows, { afterId: 99 })).toBe(300 + STEP);
    expect(positionAt(rows, { afterId: 1 }, 2)).toBe(200);
  });

  it('asks for a place by the row before it', () => {
    expect(placeAt(rows, 0)).toEqual({ place: 'top' });
    expect(placeAt(rows, 2)).toEqual({ afterId: 2 });
  });

  it('drops a row beside another, or nowhere when it is there already', () => {
    expect(placeBeside(rows, 3, 1, 'before')).toEqual({ place: 'top' });
    expect(placeBeside(rows, 3, 1, 'after')).toEqual({ afterId: 1 });
    expect(placeBeside(rows, 1, 3, 'before')).toEqual({ afterId: 2 });
    expect(placeBeside(rows, 2, 1, 'after')).toBeNull();
    expect(placeBeside(rows, 2, 3, 'before')).toBeNull();
    expect(placeBeside(rows, 2, 2, 'after')).toBeNull();
    // From another list: it is not among the rows, so every place is a new one.
    expect(placeBeside(rows, 9, 3, 'before')).toEqual({ afterId: 2 });
  });

  it('puts one group of boards in order among themselves, and leaves the others', () => {
    const boards = [1, 10, 2, 20, 3].map((id) => ({ id }));
    const after = (ids: number[]) => arranged(boards, ids).map((board) => board.id);
    expect(after([3, 2, 1])).toEqual([3, 10, 2, 20, 1]);
    expect(after([20, 99, 10])).toEqual([1, 20, 2, 10, 3]);
    expect(after([])).toEqual([1, 10, 2, 20, 3]);
  });

  it('takes one out and puts it in elsewhere', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});

describe('due dates', () => {
  it('tell how pressing one is', () => {
    const state = (dueAt: string | null, completedAt: string | null = null) =>
      dueState({ dueAt, completedAt }, now);
    expect(state(null)).toBeNull();
    expect(state(at(-1))).toBe('overdue');
    expect(state(at(1))).toBe('soon');
    expect(state(at(3))).toBe('later');
    expect(state(at(-1), at(0))).toBe('done');
  });

  it('read as a person would say them', () => {
    expect(dayText(at(0, 23), now)).toBe('Today');
    expect(dayText(at(1, 1), now)).toBe('Tomorrow');
    expect(dayText(at(-1), now)).toBe('Yesterday');
    expect(dayText(at(3), now)).toBe('Saturday');
    expect(dayText(at(-10), now)).toBe('Dec 6');
    expect(dayText(at(40), now)).toBe('Jan 25, 2027');
    expect(datesText({ startAt: at(0), dueAt: at(1) }, now)).toBe('Today to Tomorrow');
    expect(datesText({ startAt: at(1), dueAt: null }, now)).toBe('Starts Tomorrow');
    expect(datesText({ startAt: null, dueAt: null }, now)).toBeNull();
  });

  it('go through the date and time fields unchanged', () => {
    const { date, time } = toFields(at(0, 9));
    expect([date, time]).toEqual(['2026-12-16', '09:00']);
    expect(fromFields(date, time)).toBe(at(0, 9));
    expect(fromFields('', '09:00')).toBeNull();
    expect(fromFields('2026-12-16', '')).toBe(at(0, 0));
  });
});

describe('filters', () => {
  const card = aCard(12, {
    title: 'Réserver la salle',
    labelIds: [1],
    memberIds: [5],
    dueAt: at(2),
  });
  const shows = (filter: Partial<typeof NO_FILTER>, of = card) =>
    matches(of, { ...NO_FILTER, ...filter }, now);

  it('find words in any order and case, accents or not, and a number', () => {
    expect(shows({ text: 'SALLE reserver' })).toBe(true);
    expect(shows({ text: 'salle lundi' })).toBe(false);
    expect(shows({ text: '#12' })).toBe(true);
    expect(shows({ text: '#1' })).toBe(false);
  });

  it('take any of the labels, any of the people, and every part', () => {
    expect(shows({ labelIds: [1, 2] })).toBe(true);
    expect(shows({ labelIds: [2] })).toBe(false);
    expect(shows({ labelIds: [1], memberIds: [6] })).toBe(false);
    expect(shows({ memberIds: [NOBODY] })).toBe(false);
    expect(shows({ memberIds: [NOBODY, 6] }, aCard(1))).toBe(true);
  });

  it('know when a card is due, and leave done ones out', () => {
    expect(shows({ due: 'week' })).toBe(true);
    expect(shows({ due: 'day' })).toBe(false);
    expect(shows({ due: 'overdue' }, aCard(1, { dueAt: at(-1) }))).toBe(true);
    expect(shows({ due: 'overdue' }, aCard(1, { dueAt: at(-1), completedAt: at(0) }))).toBe(false);
    expect(shows({ due: 'none' }, aCard(1))).toBe(true);
    expect(shows({ done: 'open' })).toBe(true);
    expect(shows({ done: 'done' })).toBe(false);
  });

  it('go through an address and back, and nothing odd comes in that way', () => {
    const filter = {
      text: 'a & b',
      labelIds: [1, 2],
      memberIds: [0],
      due: 'week' as const,
      done: 'open' as const,
    };
    const query = new URLSearchParams('card=4');
    filterToQuery(filter, query);
    expect(filterFromQuery(new URLSearchParams(query.toString()))).toEqual(filter);
    expect(query.get('card')).toBe('4');
    expect(filterCount(filter)).toBe(6);
    filterToQuery(NO_FILTER, query);
    expect(query.toString()).toBe('card=4');
    expect(filterFromQuery(new URLSearchParams('labels=x,-1,3&due=never&done=1'))).toEqual({
      ...NO_FILTER,
      labelIds: [3],
    });
  });
});

describe('mentions', () => {
  const people = [
    { userId: 1, displayName: 'Mia' },
    { userId: 2, displayName: 'Mia Novak' },
    { userId: 3, displayName: 'Sam (ops)' },
  ];

  it('are written as names and sent as ids, the longest name that fits', () => {
    const sent = encodeMentions('@Mia Novak and @mia, ask @Sam (ops)!', people);
    expect(sent).toBe('@[Mia Novak](user:2) and @[Mia](user:1), ask @[Sam (ops)](user:3)!');
    expect(decodeMentions(sent)).toBe('@Mia Novak and @Mia, ask @Sam (ops)!');
    expect(encodeMentions('@everyone look', people)).toBe('@[Everyone](user:all) look');
  });

  it('leave addresses and other names alone', () => {
    for (const text of ['me@Mia.example', '@Miami', '@Nobody', 'no @ here'])
      expect(encodeMentions(text, people)).toBe(text);
  });

  it('become bold text that can not turn into anything else', () => {
    expect(mentionsToMarkdown('Hi @[Mia](user:1)')).toBe('Hi **@Mia**');
    expect(mentionsToMarkdown('@[<b>*x*](user:1)')).toBe('**@\\<b\\>\\*x\\***');
  });

  it('are looked up while they are typed', () => {
    expect(mentionAt('hey @mi', 7)).toEqual({ from: 4, query: 'mi' });
    expect(mentionAt('hey @', 5)).toEqual({ from: 4, query: '' });
    expect(mentionAt('me@mi', 5)).toBeNull();
    expect(mentionAt('hey @mia ', 9)).toBeNull();
    expect(suggestPeople(people, 'nov').map((each) => each.userId)).toEqual([2]);
  });
});

describe('activity', () => {
  const entry = (action: string, details: Record<string, unknown> | null): BoardActivity => ({
    id: 1,
    cardId: 1,
    actorId: 5,
    actorName: 'Mia',
    rule: null,
    action,
    at: at(0),
    details,
  });

  it('has words for everything the server records', () => {
    const source = readFileSync(join(CORE, 'BoardActions.cs'), 'utf8');
    const actions = source.slice(source.indexOf('class BoardActions'));
    const recorded = [...actions.matchAll(/ = "([a-z-]+)";/g)].map((match) => match[1]);
    expect(recorded.length).toBeGreaterThan(40);
    expect(recorded.filter((action) => !KNOWN_ACTIONS.includes(action ?? ''))).toEqual([]);
  });

  it('says what was done', () => {
    const moved = entry('card-moved', { card: 'Press kit', from: 'To do', to: 'Doing' });
    expect(activityText(moved)).toBe('moved "Press kit" from "To do" to "Doing"');
    expect(activityText(moved, true)).toBe('moved this card from "To do" to "Doing"');
    expect(activityText(entry('cards-archived', { list: 'Done', cards: 1 }))).toBe(
      'archived 1 card in "Done"',
    );
    expect(activityText(entry('member-set', { name: 'Sam', role: 'viewer' }))).toBe(
      'made Sam a viewer of the board',
    );
  });

  it('never ends with a hole where a detail is missing', () => {
    for (const action of KNOWN_ACTIONS)
      expect(activityText(entry(action, {}), true)).not.toMatch(/null|^\s*$/);
    expect(activityText(entry('something-new', null))).toBe('something new');
  });

  it('names who did it', () => {
    expect(activityActor(entry('x', null))).toBe('Mia');
    expect(activityActor({ ...entry('x', null), rule: 'Tidy up' })).toBe('The rule "Tidy up"');
    expect(activityActor({ ...entry('x', null), actorName: null })).toBe('Deleted account');
    expect(activityActor({ ...entry('x', null), actorName: null, actorId: null })).toBe('Runova');
  });
});

it('a field value reads as its type', () => {
  const read = (type: BoardFieldType, value: string): string | null =>
    fieldText({ type, options: [{ id: 'a1', name: 'High', color: 'red' }] }, value);
  expect(read('text', 'Printer')).toBe('Printer');
  expect(read('number', '12.5')).toBe('12.5');
  expect(read('checkbox', 'true')).toBe('Yes');
  expect(read('checkbox', 'false')).toBeNull();
  expect(read('date', '2026-12-24')).toBe('Dec 24, 2026');
  expect(read('date', 'soon')).toBeNull();
  expect(read('select', 'a1')).toBe('High');
  expect(read('select', 'gone')).toBeNull();
});

describe('colors', () => {
  /** The contrast of two `#rrggbb` colors, by WCAG. */
  const contrast = (a: string, b: string): number => {
    const light = (hex: string): number => {
      const [r = 0, g = 0, blue = 0] = [1, 3, 5].map((from) => {
        const part = Number.parseInt(hex.slice(from, from + 2), 16) / 255;
        return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
    };
    const [high = 0, low = 0] = [light(a), light(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };

  it('are the ones the server knows', () => {
    const source = readFileSync(join(CORE, 'BoardColors.cs'), 'utf8');
    for (const { name } of LABEL_COLORS) expect(source).toContain(`"${name}"`);
    for (const { name } of BACKGROUNDS) expect(source).toContain(`"${name}"`);
    const names = [...source.matchAll(/"([a-z]+)"/g)].map((match) => match[1]);
    expect(new Set(names).size).toBe(LABEL_COLORS.length + BACKGROUNDS.length);
  });

  it('can be read: text on a label, and white on every background', () => {
    for (const color of LABEL_COLORS)
      expect(contrast(color.solid, color.ink), color.name).toBeGreaterThan(7);
    for (const each of BACKGROUNDS)
      expect(contrast(each.base, '#ffffff'), each.name).toBeGreaterThan(7);
  });

  it('have something for a name they do not know', () => {
    expect(labelColor('mauve').name).toBe('gray');
    expect(background('mauve').name).toBe('runova');
  });

  it('draw a new board in the Runova green, offered first', () => {
    expect(BACKGROUNDS[0]).toMatchObject({ name: 'runova', label: 'Runova' });
  });

  it('give a person their initials and always the same color', () => {
    expect(avatar(5, 'Mia Elena Novak').initials).toBe('MN');
    expect(avatar(5, ' ').initials).toBe('?');
    expect(avatar(5, 'A').color).toBe(avatar(5, 'B').color);
  });
});

it('a problem says the first field message, or what it has', () => {
  expect(problemText({ ...aProblem(400), errors: { name: ['Too long.'] } })).toBe('Too long.');
  expect(problemText(aProblem(409, 'The board is full.'))).toBe('The board is full.');
  expect(problemText({ ...aProblem(0, ''), title: '' })).toBe('That did not work. Try again.');
});
