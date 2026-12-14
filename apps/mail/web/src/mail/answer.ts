import type { IdentityDto, MessageDto, Person } from '@runova/mail-ui';
import { escapeHtml, QUOTE_CLASS } from './letter';
import { unique, written } from './people';
import { fullDate } from './when';

/** What somebody writes. The quoted letter is kept apart, as it is not theirs to change. */
export interface Writing {
  from: string | null;
  to: Person[];
  cc: Person[];
  bcc: Person[];
  subject: string;
  html: string;
  quote: string | null;
  answersId: string | null;
  isForward: boolean;
}

export const SIGNATURE_CLASS = 'runova_signature';

/** The text of a new letter: a line to begin on, and the signature of the address it is from. */
export const emptyText = (identity?: IdentityDto): string =>
  identity?.signature
    ? `<p></p><div class="${SIGNATURE_CLASS}">${identity.signature}</div>`
    : '<p></p>';

/** The same text with the signature of another address. */
export function withSignature(html: string, identity?: IdentityDto): string {
  const body = parsed(html);
  for (const old of body.querySelectorAll(`.${SIGNATURE_CLASS}`)) old.remove();
  const text = body.innerHTML || '<p></p>';
  return identity?.signature
    ? `${text}<div class="${SIGNATURE_CLASS}">${identity.signature}</div>`
    : text;
}

export const usual = (identities: IdentityDto[]): IdentityDto | undefined =>
  identities.find((one) => one.isDefault) ?? identities[0];

export function newLetter(identities: IdentityDto[], to: Person[] = []): Writing {
  const identity = usual(identities);
  return {
    from: identity?.address ?? null,
    to,
    cc: [],
    bcc: [],
    subject: '',
    html: emptyText(identity),
    quote: null,
    answersId: null,
    isForward: false,
  };
}

export type AnswerKind = 'reply' | 'replyAll' | 'forward';

const prefixed = (isForward: boolean, subject: string): string =>
  (isForward ? /^fwd?\s*:/i : /^re\s*:/i).test(subject)
    ? subject
    : `${isForward ? 'Fwd' : 'Re'}: ${subject}`.trim();

const people = (list: Person[]): string => escapeHtml(list.map(written).join(', '));

/** The letter below an answer, with who wrote it and when. */
function quoteOf(message: MessageDto, isForward: boolean): string {
  const { summary } = message;
  const at = escapeHtml(fullDate(summary.sentAt ?? summary.receivedAt));
  const body =
    message.html ?? `<div style="white-space:pre-wrap">${escapeHtml(message.text ?? '')}</div>`;
  if (!isForward)
    return `<p>On ${at}, ${people([summary.from])} wrote:</p><blockquote type="cite">${body}</blockquote>`;
  const lines = [
    ['From', people([summary.from])],
    ['Date', at],
    ['Subject', escapeHtml(summary.subject)],
    ['To', people(summary.to)],
    ['Cc', people(message.cc)],
  ]
    .filter(([, value]) => value)
    .map(([name, value]) => `<b>${name}:</b> ${value}`);
  return `<p>${['---------- Forwarded message ----------', ...lines].join('<br>')}</p>${body}`;
}

const lower = (person: { address: string }): string => person.address.toLowerCase();

/** `message` has its pictures from the internet in it, as whoever reads the answer should see them. */
export function answerTo(
  message: MessageDto,
  kind: AnswerKind,
  identities: IdentityDto[],
): Writing {
  const { summary, cc } = message;
  const isForward = kind === 'forward';
  const own = new Set(identities.map(lower));
  const isMine = (person: Person) => own.has(lower(person));
  const named = new Set([...summary.to, ...cc, ...message.bcc, summary.from].map(lower));
  const identity = identities.find((one) => named.has(lower(one))) ?? usual(identities);

  // Answering one's own letter goes on with the people it was for.
  const sender = message.replyTo.length > 0 ? message.replyTo : [summary.from];
  const back = isMine(summary.from) && summary.to.length > 0 ? summary.to : sender;
  const everybody = unique([...back, ...summary.to]).filter((person) => !isMine(person));
  const toAll = everybody.length > 0 ? everybody : back;
  const to = isForward ? [] : kind === 'replyAll' ? toAll : back;
  const taken = new Set(to.map(lower));
  return {
    from: identity?.address ?? null,
    to,
    cc:
      kind === 'replyAll' ? unique(cc).filter((one) => !isMine(one) && !taken.has(lower(one))) : [],
    bcc: [],
    subject: prefixed(isForward, summary.subject),
    html: emptyText(identity),
    quote: quoteOf(message, isForward),
    answersId: summary.id,
    isForward,
  };
}

/** The whole letter, as it is saved and sent. */
export const wholeText = ({ html, quote }: Pick<Writing, 'html' | 'quote'>): string =>
  quote === null ? html : `${html}<div class="${QUOTE_CLASS}">${quote}</div>`;

const parsed = (html: string): HTMLElement =>
  new DOMParser().parseFromString(html, 'text/html').body;

/** Takes a saved letter apart again. */
export function splitText(whole: string): Pick<Writing, 'html' | 'quote'> {
  const body = parsed(whole);
  const last = body.lastElementChild;
  if (!last?.matches(`div.${QUOTE_CLASS}`)) return { html: whole, quote: null };
  last.remove();
  return { html: body.innerHTML, quote: last.innerHTML };
}

/** Nothing of the text was typed by anybody. */
export function isBlank(html: string): boolean {
  const body = parsed(html);
  for (const signature of body.querySelectorAll(`.${SIGNATURE_CLASS}`)) signature.remove();
  return body.textContent?.trim() === '' && body.querySelector('img') === null;
}
