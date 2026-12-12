import type { BoardPerson } from './model';

/**
 * Mentions in a comment. The API wants `@[Mia](user:12)`; people write and read `@Mia`.
 */
const TOKEN = /@\[([^\]\r\n]{1,120})\]\(user:(all|\d{1,18})\)/g;

export const EVERYONE = 'Everyone';

type Named = Pick<BoardPerson, 'userId' | 'displayName'>;

/** The text as it is written in a field. */
export const decodeMentions = (text: string): string => text.replace(TOKEN, '@$1');

/** Back to the API's form: every `@Name` of someone on the board, the longest name that fits. */
export function encodeMentions(text: string, people: readonly Named[]): string {
  const names = [
    ...people.map((person) => ({ name: person.displayName, id: String(person.userId) })),
    { name: EVERYONE, id: 'all' },
  ]
    // A name with a bracket in it can not be written in the API's form.
    .filter(({ name }) => name.length > 0 && name.length <= 120 && !/[\]\r\n]/.test(name))
    .sort((a, b) => b.name.length - a.name.length);
  let out = '';
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at + 1);
    const before = at === 0 ? ' ' : text.charAt(at - 1);
    const hit =
      text[at] === '@' && !/[\p{L}\p{N}_]/u.test(before)
        ? names.find(
            ({ name }) =>
              rest.toLowerCase().startsWith(name.toLowerCase()) &&
              !/^[\p{L}\p{N}_]/u.test(rest.slice(name.length)),
          )
        : undefined;
    if (hit) {
      out += `@[${hit.name}](user:${hit.id})`;
      at += 1 + hit.name.length;
    } else {
      out += text.charAt(at);
      at += 1;
    }
  }
  return out;
}

/** Markdown with each mention as bold text, for a renderer that knows nothing of mentions. */
export const mentionsToMarkdown = (text: string): string =>
  text.replace(TOKEN, (_, name: string) => `**@${name.replace(/([\\`*_[\]<>])/g, '\\$1')}**`);

/** The `@na` being written at the caret, for a list of people to pick from. */
export function mentionAt(text: string, caret: number): { from: number; query: string } | null {
  const line = text.slice(0, caret);
  const from = line.lastIndexOf('@');
  if (from < 0 || (from > 0 && /[\p{L}\p{N}_]/u.test(line.charAt(from - 1)))) return null;
  const query = line.slice(from + 1);
  return query.length > 40 || /[\r\n@]/.test(query) || /\s$/.test(query) ? null : { from, query };
}

/** Those whose name, or a word of it, starts with what was typed. */
export function suggestPeople<T extends Named>(people: readonly T[], query: string, most = 6): T[] {
  const wanted = query.toLowerCase();
  return people
    .filter((person) => {
      const name = person.displayName.toLowerCase();
      return name.startsWith(wanted) || name.split(/\s+/).some((word) => word.startsWith(wanted));
    })
    .slice(0, most);
}
