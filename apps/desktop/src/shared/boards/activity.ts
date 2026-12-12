import type { BoardActivity } from './model';

type Details = Record<string, unknown>;

const quoted = (value: unknown): string => `"${String(value)}"`;
const some = (value: unknown, what: string): string =>
  `${Number(value)} ${what}${Number(value) === 1 ? '' : 's'}`;

/**
 * What each entry says after who did it. `here` is for a card's own activity, where naming the card
 * on every line would only be noise.
 */
const TEXTS: Record<string, (d: Details, card: string) => string> = {
  'board-created': () => 'made this board',
  'board-updated': (d) => {
    const fields = Array.isArray(d.fields) ? d.fields.map(String) : [];
    if (fields.length === 1 && fields[0] === 'name')
      return `renamed the board to ${quoted(d.name)}`;
    if (fields.length === 1 && fields[0] === 'visibility')
      return d.visibility === 'private' ? 'made the board private' : 'opened the board to the team';
    return `changed the board's ${fields.join(', ') || 'settings'}`;
  },
  'board-closed': () => 'closed the board',
  'board-reopened': () => 'opened the board again',
  'board-claimed': () => 'took over the board',
  'board-templated': (d) =>
    d.isTemplate ? 'made the board a template' : 'made the template a board again',
  'board-copied': () => 'made this board as a copy of another',
  'board-imported': () => 'made this board from a file',
  'board-shared': () => 'turned on the share link',
  'board-unshared': () => 'turned off the share link',
  'member-set': (d) =>
    `made ${String(d.name)} ${d.role === 'admin' ? 'an admin' : `a ${String(d.role)}`} of the board`,
  'member-removed': (d) => `took ${String(d.name)} off the board`,
  'list-created': (d) => `added the list ${quoted(d.list)}`,
  'list-updated': (d) =>
    d.was
      ? `renamed the list ${quoted(d.was)} to ${quoted(d.list)}`
      : `changed the list ${quoted(d.list)}`,
  'list-moved': (d) =>
    d.toAnotherBoard
      ? `moved the list ${quoted(d.list)} to another board`
      : d.fromBoard
        ? `moved the list ${quoted(d.list)} here from ${quoted(d.fromBoard)}`
        : `moved the list ${quoted(d.list)}`,
  'list-copied': (d) => `copied the list ${quoted(d.from)} with ${some(d.cards, 'card')}`,
  'list-sorted': (d) => `sorted the list ${quoted(d.list)}`,
  'list-archived': (d) => `archived the list ${quoted(d.list)}`,
  'list-restored': (d) => `brought back the list ${quoted(d.list)}`,
  'list-deleted': (d) => `deleted the list ${quoted(d.list)}`,
  'cards-moved': (d) => `moved ${some(d.cards, 'card')} from ${quoted(d.from)} to ${quoted(d.to)}`,
  'cards-archived': (d) => `archived ${some(d.cards, 'card')} in ${quoted(d.list)}`,
  'card-created': (d, card) => (d.list ? `added ${card} to ${quoted(d.list)}` : `added ${card}`),
  'card-updated': (d, card) =>
    d.was
      ? `renamed ${quoted(d.was)} to ${quoted(d.card)}`
      : d.description
        ? `changed the description of ${card}`
        : `changed ${card}`,
  'card-moved': (d, card) =>
    d.toAnotherBoard
      ? `moved ${card} to another board`
      : d.fromAnotherBoard
        ? `moved ${card} here from another board`
        : `moved ${card} from ${quoted(d.from)} to ${quoted(d.to)}`,
  'card-copied': (d, card) =>
    d.from ? `copied ${card} from ${quoted(d.from)}` : `copied ${card} here`,
  'card-archived': (_, card) => `archived ${card}`,
  'card-restored': (_, card) => `brought back ${card}`,
  'card-deleted': (_, card) => `deleted ${card}`,
  'card-completed': (_, card) => `completed ${card}`,
  'card-reopened': (_, card) => `reopened ${card}`,
  'card-dates-changed': (d, card) =>
    d.dueAt || d.startAt ? `changed the dates of ${card}` : `took the dates off ${card}`,
  'card-assigned': (d, card) => `put ${String(d.name)} on ${card}`,
  'card-unassigned': (d, card) => `took ${String(d.name)} off ${card}`,
  'card-labelled': (d, card) => `added the label ${quoted(d.label || d.color)} to ${card}`,
  'card-unlabelled': (d, card) => `took the label ${quoted(d.label || d.color)} off ${card}`,
  'card-repeated': (_, card) => `made the next ${card}, since it repeats`,
  'checklist-added': (d, card) => `added the checklist ${quoted(d.checklist)} to ${card}`,
  'checklist-removed': (d, card) => `removed the checklist ${quoted(d.checklist)} from ${card}`,
  'item-completed': (d, card) => `ticked ${quoted(d.item)} on ${card}`,
  'item-reopened': (d, card) => `unticked ${quoted(d.item)} on ${card}`,
  'comment-added': (_, card) => `commented on ${card}`,
  'comment-deleted': (_, card) => `deleted a comment on ${card}`,
  'file-added': (d, card) => `added the file ${quoted(d.file)} to ${card}`,
  'link-added': (d, card) => `added the link ${quoted(d.link)} to ${card}`,
  'attachment-removed': (d, card) => `removed ${quoted(d.name)} from ${card}`,
  'field-created': (d) => `added the field ${quoted(d.field)}`,
  'field-deleted': (d) => `deleted the field ${quoted(d.field)}`,
  'field-set': (d, card) =>
    d.value === null || d.value === undefined
      ? `cleared ${quoted(d.field)} on ${card}`
      : `set ${quoted(d.field)} to ${quoted(d.value)} on ${card}`,
  'rule-created': (d) => `added the rule ${quoted(d.rule)}`,
  'rule-updated': (d) =>
    d.enabled === false
      ? `turned off the rule ${quoted(d.rule)}`
      : `changed the rule ${quoted(d.rule)}`,
  'rule-deleted': (d) => `deleted the rule ${quoted(d.rule)}`,
  'card-related': (_, card) => `linked another card to ${card}`,
  'card-unrelated': (_, card) => `unlinked a card from ${card}`,
};

/** Who did it: a person, a rule, or someone whose account is gone. */
export const activityActor = (entry: BoardActivity): string =>
  entry.rule
    ? `The rule ${quoted(entry.rule)}`
    : (entry.actorName ?? (entry.actorId === null ? 'Runova' : 'Deleted account'));

/** What was done, to follow the name. An action this version does not know still says something. */
export function activityText(entry: BoardActivity, here = false): string {
  const details = entry.details ?? {};
  const card = here ? 'this card' : quoted(details.card);
  return TEXTS[entry.action]?.(details, card) ?? entry.action.replaceAll('-', ' ');
}

/** The actions this file has words for, for a test to hold against the server's list. */
export const KNOWN_ACTIONS: readonly string[] = Object.keys(TEXTS);
