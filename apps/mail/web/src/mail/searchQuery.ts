/** The parts of a search, as the form has them. */
export interface SearchParts {
  words: string;
  from: string;
  to: string;
  subject: string;
  in: string;
  label: string;
  after: string;
  before: string;
  hasFile: boolean;
  isUnread: boolean;
  isStarred: boolean;
}

export const EMPTY_QUERY: SearchParts = {
  words: '',
  from: '',
  to: '',
  subject: '',
  in: '',
  label: '',
  after: '',
  before: '',
  hasFile: false,
  isUnread: false,
  isStarred: false,
};

const TEXTS = ['from', 'to', 'subject', 'in', 'label', 'after', 'before'] as const;
const FLAGS = {
  'has:attachment': 'hasFile',
  'is:unread': 'isUnread',
  'is:starred': 'isStarred',
} as const;

/** One operator with its value. The server knows no way to write a quote inside of quotes. */
const part = (name: string, value: string): string => {
  const clean = value.replaceAll('"', ' ').trim();
  if (!clean) return '';
  return /[\s:]/.test(clean) ? `${name}:"${clean}"` : `${name}:${clean}`;
};

export const writeQuery = (parts: SearchParts): string =>
  [
    ...TEXTS.map((name) => part(name, parts[name])),
    ...Object.entries(FLAGS).map(([text, flag]) => (parts[flag] ? text : '')),
    parts.words.trim(),
  ]
    .filter(Boolean)
    .join(' ');

/** Fills the form from what is in the box. What it has no field for stays with the words. */
export function readQuery(text: string): SearchParts {
  const parts = { ...EMPTY_QUERY };
  const words = text.replace(
    /(?<!\S)([a-z]+):(?:"([^"]*)"|(\S+))/gi,
    (whole, operator: string, quoted?: string, plain?: string) => {
      const name = operator.toLowerCase();
      const value = quoted ?? plain ?? '';
      const flag = FLAGS[`${name}:${value.toLowerCase()}` as keyof typeof FLAGS];
      const field = TEXTS.find((one) => one === name);
      if (flag) parts[flag] = true;
      else if (field && !parts[field]) parts[field] = value;
      else return whole;
      return '';
    },
  );
  parts.words = words.replace(/\s+/g, ' ').trim();
  return parts;
}
