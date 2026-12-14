import type { Person } from '@runova/mail-ui';

/** How an address is written by itself, as far as a person can get it wrong. The server looks closely. */
const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:".]{2,}$/;

export const isAddress = (text: string): boolean => ADDRESS.test(text);

export const nameOf = (person: Person): string => person.name || person.address;

/** The first name, where there is a name with more than one. */
export const shortName = (person: Person): string => {
  const [first = ''] = (person.name ?? '').split(/[\s,]+/);
  return first || person.address.split('@')[0] || person.address;
};

export const written = (person: Person): string =>
  person.name ? `${person.name} <${person.address}>` : person.address;

/** Reads what somebody typed or pasted: `Kim Moss <kim@example.org>, lee@example.org; ...` */
export function readPeople(text: string): Person[] {
  const people: Person[] = [];
  let part = '';
  let isQuoted = false;
  const take = () => {
    const entry = part.trim();
    part = '';
    if (!entry) return;
    const named = /^"?([^"<]*?)"?\s*<([^<>]*)>$/.exec(entry);
    people.push(
      named?.[2]
        ? { name: named[1]?.trim() || null, address: named[2].trim().toLowerCase() }
        : { name: null, address: entry.toLowerCase() },
    );
  };
  for (const letter of text) {
    if (letter === '"') isQuoted = !isQuoted;
    if (!isQuoted && /[,;\n]/.test(letter)) take();
    else part += letter;
  }
  take();
  return people;
}

/** One of each, in the order they came. */
export const unique = (people: Person[]): Person[] => [
  ...new Map(people.map((person) => [person.address.toLowerCase(), person])).values(),
];

const HUES = [4, 28, 45, 95, 150, 175, 205, 235, 265, 325];

/** The same person always has the same color. */
export function hueOf(address: string): number {
  let sum = 0;
  for (const letter of address) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
  return HUES[sum % HUES.length] ?? 150;
}

/** The people of a conversation in the width of a column: "Kim, me, Lee". */
export function whoIsIn(people: Person[], own: ReadonlySet<string>): string {
  const [only] = people;
  if (people.length === 1 && only) return own.has(only.address) ? 'me' : nameOf(only);
  const names = people.map((one) => (own.has(one.address) ? 'me' : shortName(one)));
  return names.length > 4 ? [names[0], '…', ...names.slice(-2)].join(', ') : names.join(', ');
}
