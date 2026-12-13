import { WEEKDAYS } from './calendar';
import { timeOfDay } from './due';
import { fieldText } from './fields';
import type { BoardContent, RuleDefinition, RulePart } from './model';
import { inOrder } from './order';
import { labelColor } from './palette';

/**
 * What a board's rules can be made of (E140, E142): how each part is called where it is picked,
 * which fields it has and how it reads. The fields are those of `RuleParts.cs` on the server, with a
 * question mark for one that may stay empty, and a test holds the two together.
 */
export type RuleRole = 'trigger' | 'condition' | 'action';

export interface PartSpec {
  type: string;
  label: string;
  fields: string;
  /** The heading it is under where there are many to pick from. */
  group: string;
}

const spec = (group: string, type: string, label: string, fields = ''): PartSpec => ({
  type,
  label,
  fields,
  group,
});

export const TRIGGERS: readonly PartSpec[] = [
  spec('Cards', 'card-added', 'A card gets to a list', 'listId?'),
  spec('Cards', 'card-created', 'A card is made', 'listId?'),
  spec('Cards', 'card-moved', 'A card is moved', 'listId? fromListId?'),
  spec('Cards', 'card-completed', 'A card is marked as done'),
  spec('Cards', 'card-reopened', 'A card is opened again'),
  spec('Cards', 'card-archived', 'A card is archived'),
  spec('What is on a card', 'label-added', 'A label is added', 'labelId?'),
  spec('What is on a card', 'label-removed', 'A label is taken off', 'labelId?'),
  spec('What is on a card', 'member-added', 'Someone is put on a card', 'userId?'),
  spec('What is on a card', 'member-removed', 'Someone is taken off a card', 'userId?'),
  spec('What is on a card', 'checklist-completed', 'A checklist is finished', 'text?'),
  spec('What is on a card', 'comment-added', 'Someone comments', 'text?'),
  spec('What is on a card', 'field-changed', 'A field changes', 'fieldId value?'),
  spec('Time', 'dates-changed', 'The dates of a card change'),
  spec('Time', 'due', 'Around a due date', 'minutes'),
  spec('Time', 'schedule', 'On a schedule', 'unit every? day? minutes timeZone'),
  spec('Buttons', 'card-button', 'A button on every card', 'color?'),
  spec('Buttons', 'board-button', 'A button on the board', 'color?'),
];

export const CONDITIONS: readonly PartSpec[] = [
  spec('', 'list', 'The list it is in', 'listId'),
  spec('', 'label', 'A label on it', 'labelId'),
  spec('', 'member', 'Who is on it', 'userId?'),
  spec('', 'due', 'When it is due', 'value'),
  spec('', 'completed', 'Whether it is done'),
  spec('', 'checklists', 'Whether its checklists are finished'),
  spec('', 'text', 'What it says', 'text'),
  spec('', 'field', 'A field', 'fieldId value?'),
  spec('', 'idle', 'How long nothing changed', 'days'),
];

export const ACTIONS: readonly PartSpec[] = [
  spec('The card', 'move', 'Move it to a list', 'listId place?'),
  spec('The card', 'complete', 'Mark it as done'),
  spec('The card', 'reopen', 'Open it again'),
  spec('The card', 'archive', 'Archive it'),
  spec('What is on it', 'add-label', 'Add a label', 'labelId'),
  spec('What is on it', 'remove-label', 'Take a label off', 'labelId?'),
  spec('What is on it', 'add-member', 'Put someone on it', 'userId?'),
  spec('What is on it', 'remove-member', 'Take someone off it', 'userId?'),
  spec('What is on it', 'set-due', 'Set its due date', 'days minutes timeZone'),
  spec('What is on it', 'clear-due', 'Take its due date off'),
  spec('What is on it', 'set-cover', 'Set its color', 'color?'),
  spec('What is on it', 'set-field', 'Fill in a field', 'fieldId value?'),
  spec('What is on it', 'add-checklist', 'Add a checklist', 'text items'),
  spec('People', 'comment', 'Write a comment', 'text'),
  spec('People', 'notify', 'Tell someone', 'text userId?'),
  spec('The board', 'create-card', 'Make a new card', 'listId text? cardId? place?'),
  spec('The board', 'sort-list', 'Sort a list', 'listId value'),
];

export const SPECS = { trigger: TRIGGERS, condition: CONDITIONS, action: ACTIONS } as const;

export const specOf = (role: RuleRole, type: string): PartSpec | undefined =>
  SPECS[role].find((each) => each.type === type);

/** Whether a part has a field, and whether it may stay empty. */
export function fieldOf(spec: PartSpec, name: string): 'no' | 'optional' | 'needed' {
  const names = spec.fields.split(' ');
  return names.includes(name) ? 'needed' : names.includes(`${name}?`) ? 'optional' : 'no';
}

/** With one of these no card sets off the rule, so its conditions say which cards it is about. */
export const hasNoCard = (trigger: RulePart): boolean =>
  trigger.type === 'schedule' || trigger.type === 'board-button';
export const isButton = (trigger: RulePart): boolean =>
  trigger.type === 'card-button' || trigger.type === 'board-button';

/** Done once a run and not to each card. */
const isOnce = (action: RulePart): boolean =>
  action.type === 'create-card' || action.type === 'sort-list';

export const SORTS: readonly { value: string; label: string; text: string }[] = [
  { value: 'due', label: 'What is due first', text: 'by due date' },
  { value: 'title', label: 'Title, A to Z', text: 'by title' },
  { value: 'newest', label: 'Newest first', text: 'newest first' },
  { value: 'created', label: 'Oldest first', text: 'oldest first' },
];

export const DUE_CONDITIONS: readonly { value: string; label: string; is: string; not: string }[] =
  [
    { value: 'overdue', label: 'Overdue', is: 'it is overdue', not: 'it is not overdue' },
    {
      value: 'day',
      label: 'Due by tomorrow',
      is: 'it is due by tomorrow',
      not: 'it is not due by tomorrow',
    },
    {
      value: 'week',
      label: 'Due within a week',
      is: 'it is due within a week',
      not: 'it is not due within a week',
    },
    {
      value: 'month',
      label: 'Due within a month',
      is: 'it is due within a month',
      not: 'it is not due within a month',
    },
    { value: 'any', label: 'Has a due date', is: 'it has a due date', not: 'it has no due date' },
    { value: 'none', label: 'Has no due date', is: 'it has no due date', not: 'it has a due date' },
  ];

/** What a text can hold that is filled in when the rule runs. */
export const PLACEHOLDERS: readonly { name: string; label: string }[] = [
  { name: '{card}', label: 'Card' },
  { name: '{number}', label: 'Number' },
  { name: '{list}', label: 'List' },
  { name: '{board}', label: 'Board' },
  { name: '{person}', label: 'Who did it' },
  { name: '{date}', label: 'Today' },
];

const NINE = 9 * 60;
const DAY = 24 * 60;

/** A new part, filled in with the first that the board has of each thing it names. */
export function defaultPart(of: PartSpec, content: BoardContent, timeZone: string): RulePart {
  const part: RulePart = { type: of.type };
  const needs = (name: string): boolean => fieldOf(of, name) === 'needed';
  if (needs('listId')) part.listId = openLists(content)[0]?.id;
  if (needs('labelId')) part.labelId = inOrder(content.labels)[0]?.id;
  if (needs('fieldId')) part.fieldId = inOrder(content.fields)[0]?.id;
  if (needs('days')) part.days = of.type === 'idle' ? 7 : 1;
  if (needs('minutes')) part.minutes = of.type === 'due' ? -DAY : NINE;
  if (needs('timeZone')) part.timeZone = timeZone;
  if (of.type === 'schedule') Object.assign(part, { unit: 'week', day: 1 });
  if (of.type === 'due' && needs('value')) part.value = 'overdue';
  if (of.type === 'sort-list') part.value = 'due';
  return part;
}

const openLists = (content: BoardContent) =>
  inOrder(content.lists).filter((list) => !list.archivedAt);

const quoted = (text: string): string => `"${text}"`;
/** With the full stop, unless a text it quotes last has brought its own. */
const ended = (text: string): string => (/[.!?]"$/.test(text) ? text : `${text}.`);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

/** "2 hours", in the largest unit that is whole. */
export function lengthText(minutes: number): string {
  if (minutes > 0 && minutes % (7 * DAY) === 0) return plural(minutes / (7 * DAY), 'week');
  if (minutes > 0 && minutes % DAY === 0) return plural(minutes / DAY, 'day');
  if (minutes > 0 && minutes % 60 === 0) return plural(minutes / 60, 'hour');
  return plural(minutes, 'minute');
}

const nth = (count: number): string => {
  const ten = count % 100;
  const end = ten > 10 && ten < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][count % 10] ?? 'th');
  return `${count}${end}`;
};

/** How a part reads in the middle of a sentence. What it names that is gone is said to be. */
export function partText(role: RuleRole, part: RulePart, content: BoardContent): string {
  const list = (id: number | null | undefined): string => {
    const found = content.lists.find((each) => each.id === id);
    return found ? quoted(found.name) : 'a list that is gone';
  };
  const label = (id: number | null | undefined): string => {
    const found = content.labels.find((each) => each.id === id);
    if (!found) return 'a label that is gone';
    return `the label ${quoted(found.name || labelColor(found.color).label)}`;
  };
  const person = (id: number | null | undefined): string =>
    content.people.find((each) => each.userId === id)?.displayName ?? 'someone who is gone';
  const field = content.fields.find((each) => each.id === part.fieldId);
  const fieldName = field ? quoted(field.name) : 'a field that is gone';
  const value = (): string => {
    if (!field || !part.value) return 'nothing';
    if (field.type === 'checkbox') return part.value === 'true' ? 'ticked' : 'not ticked';
    return quoted(fieldText(field, part.value) ?? part.value);
  };
  const time = timeOfDay(part.minutes ?? 0);
  const text = quoted((part.text ?? '').trim());

  if (role === 'trigger') {
    switch (part.type) {
      case 'card-created':
        return part.listId ? `a card is made in ${list(part.listId)}` : 'a card is made';
      case 'card-added':
        return part.listId ? `a card gets to ${list(part.listId)}` : 'a card is made or moved';
      case 'card-moved':
        return [
          'a card is moved',
          part.fromListId && `from ${list(part.fromListId)}`,
          part.listId && `to ${list(part.listId)}`,
        ]
          .filter(Boolean)
          .join(' ');
      case 'card-completed':
        return 'a card is marked as done';
      case 'card-reopened':
        return 'a card is opened again';
      case 'card-archived':
        return 'a card is archived';
      case 'label-added':
        return `${part.labelId ? label(part.labelId) : 'a label'} is added to a card`;
      case 'label-removed':
        return `${part.labelId ? label(part.labelId) : 'a label'} is taken off a card`;
      case 'member-added':
        return `${part.userId ? person(part.userId) : 'someone'} is put on a card`;
      case 'member-removed':
        return `${part.userId ? person(part.userId) : 'someone'} is taken off a card`;
      case 'dates-changed':
        return 'the dates of a card change';
      case 'checklist-completed':
        return part.text
          ? `a checklist with ${text} in its name is finished`
          : 'a checklist is finished';
      case 'comment-added':
        return part.text
          ? `someone writes a comment with ${text} in it`
          : 'someone comments on a card';
      case 'field-changed':
        if (!part.value) return `${fieldName} changes`;
        return field?.type === 'checkbox'
          ? `${fieldName} is ${value()}`
          : `${fieldName} is set to ${value()}`;
      case 'due': {
        const minutes = part.minutes ?? 0;
        if (minutes === 0) return 'a card is due';
        return minutes < 0
          ? `a card is due in ${lengthText(-minutes)}`
          : `a card is ${lengthText(minutes)} overdue`;
      }
      case 'schedule': {
        const every = part.every && part.every > 1 ? `every ${nth(part.every)}` : 'every';
        if (part.unit === 'weekday') return `it is ${time} every weekday`;
        if (part.unit === 'week')
          return `it is ${time} ${every} ${WEEKDAYS[part.day ?? 1] ?? 'week'}`;
        if (part.unit === 'month') return `it is ${time} on day ${part.day ?? 1} of ${every} month`;
        return `it is ${time} ${every} day`;
      }
      case 'card-button':
        return 'someone presses the button on a card';
      case 'board-button':
        return 'someone presses the button on the board';
    }
  }

  if (role === 'condition') {
    const not = part.not === true;
    switch (part.type) {
      case 'list':
        return `it is ${not ? 'not ' : ''}in ${list(part.listId)}`;
      case 'label':
        return `it ${not ? 'does not have' : 'has'} ${label(part.labelId)}`;
      case 'member':
        if (!part.userId) return not ? 'nobody is on it' : 'someone is on it';
        return `${person(part.userId)} is ${not ? 'not ' : ''}on it`;
      case 'due': {
        const due = DUE_CONDITIONS.find((each) => each.value === part.value);
        return (not ? due?.not : due?.is) ?? 'it is due';
      }
      case 'completed':
        return not ? 'it is not done' : 'it is done';
      case 'checklists':
        return not ? 'its checklists are not finished' : 'its checklists are finished';
      case 'text':
        return `it ${not ? 'does not say' : 'says'} ${text}`;
      case 'field':
        if (!part.value) return `${fieldName} is ${not ? 'empty' : 'filled in'}`;
        return `${fieldName} is ${not ? 'not ' : ''}${value()}`;
      case 'idle':
        return not
          ? `something changed on it in the last ${plural(part.days ?? 0, 'day')}`
          : `nothing changed on it for ${plural(part.days ?? 0, 'day')}`;
    }
  }

  switch (part.type) {
    case 'move':
      return `move it to ${part.place === 'top' ? 'the top of ' : ''}${list(part.listId)}`;
    case 'complete':
      return 'mark it as done';
    case 'reopen':
      return 'open it again';
    case 'archive':
      return 'archive it';
    case 'add-label':
      return `add ${label(part.labelId)}`;
    case 'remove-label':
      return part.labelId ? `take ${label(part.labelId)} off` : 'take every label off';
    case 'add-member':
      return `put ${part.userId ? person(part.userId) : 'whoever did it'} on the card`;
    case 'remove-member':
      return `take ${part.userId ? person(part.userId) : 'everyone'} off the card`;
    case 'set-due': {
      const days = part.days ?? 0;
      return `make it due ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`} at ${time}`;
    }
    case 'clear-due':
      return 'take its due date off';
    case 'set-cover':
      return part.color
        ? `make it ${labelColor(part.color).label.toLowerCase()}`
        : 'take its color off';
    case 'set-field':
      if (!part.value) return `empty ${fieldName}`;
      return field?.type === 'checkbox'
        ? `${part.value === 'true' ? 'tick' : 'untick'} ${fieldName}`
        : `set ${fieldName} to ${value()}`;
    case 'add-checklist':
      return `add the checklist ${text}`;
    case 'comment':
      return `comment ${text}`;
    case 'notify':
      return `tell ${part.userId ? person(part.userId) : 'everyone on it'} ${text}`;
    case 'create-card': {
      const copied = content.cards.find((card) => card.id === part.cardId)?.title;
      const what = part.cardId
        ? `make a card from ${copied ? quoted(copied) : 'a template that is gone'}`
        : `make the card ${text}`;
      return `${what} ${part.place === 'top' ? 'at the top of' : 'in'} ${list(part.listId)}`;
    }
    case 'sort-list':
      return `sort ${list(part.listId)} ${SORTS.find((each) => each.value === part.value)?.text ?? ''}`.trim();
    default:
      return 'do something this version does not know';
  }
}

const joined = (parts: string[]): string =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

/** The whole rule as one sentence. */
export function ruleText(rule: RuleDefinition, content: BoardContent): string {
  const when = partText('trigger', rule.trigger, content);
  const conditions = rule.conditions.map((part) => partText('condition', part, content));
  const then = joined(rule.actions.map((part) => partText('action', part, content)));
  if (conditions.length > 0 && hasNoCard(rule.trigger))
    return `When ${when}, take every card where ${conditions.join(' and ')}: ${ended(then)}`;
  return `When ${[when, ...conditions].join(' and ')}, ${ended(then)}`;
}

const MISSING: Record<string, string> = {
  listId: 'Pick a list.',
  labelId: 'Pick a label.',
  fieldId: 'Pick a field.',
  text: 'Write the text.',
  value: 'Pick one.',
  days: 'Say how many days.',
  minutes: 'Set a time.',
  timeZone: 'Set a time zone.',
  unit: 'Say how often.',
  items: 'Add at least one item.',
};

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && !value.trim()) ||
  (Array.isArray(value) && !value.some((each) => String(each).trim()));

/** The first thing that is still missing, and the part it is missing in, named as the server does. */
export function ruleProblem(rule: RuleDefinition): { at: string; text: string } | null {
  const parts: [string, RuleRole, RulePart][] = [
    ['trigger', 'trigger', rule.trigger],
    ...rule.conditions.map((part, i): [string, RuleRole, RulePart] => [
      `conditions[${i}]`,
      'condition',
      part,
    ]),
    ...rule.actions.map((part, i): [string, RuleRole, RulePart] => [
      `actions[${i}]`,
      'action',
      part,
    ]),
  ];
  for (const [at, role, part] of parts) {
    const names = (specOf(role, part.type)?.fields ?? '').split(' ').filter(Boolean);
    const missing = names.find(
      (name) => !name.endsWith('?') && isEmpty(part[name as keyof RulePart]),
    );
    if (missing) return { at, text: MISSING[missing] ?? 'Something is missing.' };
    if (part.type === 'create-card' && isEmpty(part.text) && !part.cardId)
      return { at, text: 'Give the new card a title, or pick a template.' };
  }
  if (rule.actions.length === 0)
    return { at: 'actions', text: 'Add something for the rule to do.' };
  if (rule.conditions.length === 0 && hasNoCard(rule.trigger) && !rule.actions.every(isOnce))
    return {
      at: 'conditions',
      text: 'Say which cards this is for. Without a condition it would change every card on the board.',
    };
  return null;
}

export interface ReadyRule {
  name: string;
  rule: RuleDefinition;
}

const DONE = /\b(done|complete|completed|finished|shipped|live|closed)\b/i;

/** Rules most teams want, made for the lists this board has. */
export function readyRules(content: BoardContent, timeZone: string): ReadyRule[] {
  const lists = openLists(content);
  const done = lists.find((list) => DONE.test(list.name)) ?? lists.at(-1);
  const first = lists[0];
  const doing = lists.find((list) => list !== first && list !== done);
  const rule = (
    trigger: RulePart,
    actions: RulePart[],
    conditions: RulePart[] = [],
  ): RuleDefinition => ({ trigger, conditions, actions });
  return [
    ...(done
      ? [
          {
            name: `Done in ${done.name}`,
            rule: rule({ type: 'card-added', listId: done.id }, [{ type: 'complete' }]),
          },
          {
            name: `To ${done.name} when done`,
            rule: rule({ type: 'card-completed' }, [
              { type: 'move', listId: done.id, place: 'top' },
            ]),
          },
        ]
      : []),
    {
      name: 'Remind a day before',
      rule: rule(
        { type: 'due', minutes: -DAY },
        [{ type: 'notify', text: '{card} is due tomorrow.' }],
        [{ type: 'completed', not: true }],
      ),
    },
    {
      name: 'Put cards away',
      rule: rule(
        { type: 'schedule', unit: 'week', day: 1, minutes: 7 * 60, timeZone },
        [{ type: 'archive' }],
        [{ type: 'completed' }, { type: 'idle', days: 14 }],
      ),
    },
    {
      name: 'Done when its checklists are',
      rule: rule({ type: 'checklist-completed' }, [{ type: 'complete' }], [{ type: 'checklists' }]),
    },
    {
      name: 'Whoever makes it has it',
      rule: rule({ type: 'card-created' }, [{ type: 'add-member' }]),
    },
    ...(doing
      ? [
          {
            name: 'I take this',
            rule: rule({ type: 'card-button', color: 'blue' }, [
              { type: 'add-member' },
              { type: 'move', listId: doing.id, place: 'top' },
            ]),
          },
        ]
      : []),
    ...(first
      ? [
          {
            name: 'Weekly planning',
            rule: rule({ type: 'schedule', unit: 'week', day: 1, minutes: NINE, timeZone }, [
              { type: 'create-card', listId: first.id, text: 'Plan the week', place: 'top' },
            ]),
          },
        ]
      : []),
  ];
}
