import type { MessageDto, ReadAttachment } from '@runova/mail-ui';

/**
 * The document a letter is drawn in. The server has cleaned the HTML, the frame around it runs nothing,
 * and the policy in here loads no picture from the internet until the reader wants them.
 */

/** The letter that an answer written here carries below it. */
export const QUOTE_CLASS = 'runova_quote';

/** The same in what other programs write. */
const QUOTES = [
  `div.${QUOTE_CLASS}`,
  'div.gmail_quote',
  'div.gmail_quote_container',
  'blockquote[type="cite"]',
  'div.yahoo_quoted',
  'div.moz-cite-prefix',
].join(',');

const FILES = '/api/v1/mail/messages';

type Picture = Pick<ReadAttachment, 'index' | 'contentId'>;

export const fileUrl = (message: string, index: number, isInline = false): string =>
  `${FILES}/${message}/attachments/${index}${isInline ? '?inline=true' : ''}`;

function unescaped(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Puts the addresses of its files where a letter names them as `cid:`. */
export function showPictures(html: string, message: string, files: Picture[]): string {
  return html.replace(/(["'])cid:([^"']+)\1/gi, (whole, quote: string, id: string) => {
    const file = files.find((one) => one.contentId === unescaped(id));
    return file ? `${quote}${fileUrl(message, file.index, true)}${quote}` : whole;
  });
}

/** And back, for a letter that is saved. */
export function hidePictures(html: string, message: string, files: Picture[]): string {
  let text = html;
  for (const { index, contentId } of files) {
    if (contentId)
      text = text.replaceAll(
        `"${fileUrl(message, index, true)}"`,
        `"cid:${contentId.replaceAll('"', '')}"`,
      );
  }
  return text;
}

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Says where a picture from the internet would be, in place of one that looks broken. */
export function boxPictures(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const pictures = [...body.querySelectorAll('img')].filter(
    (one) => !/^(data:|\/|cid:)/i.test(one.getAttribute('src') ?? ''),
  );
  if (pictures.length === 0) return html;
  for (const picture of pictures) {
    const size = (name: string) => Number.parseInt(picture.getAttribute(name) ?? '', 10) || 0;
    const [width, height, alt] = [size('width'), size('height'), picture.getAttribute('alt')];
    const isCounter = (width > 0 && width < 3) || (height > 0 && height < 3);
    if (isCounter || !(alt || (width && height))) {
      picture.remove();
      continue;
    }
    const box = body.ownerDocument.createElement('span');
    box.className = 'runova_picture';
    box.textContent = alt;
    if (width) box.style.width = `${width}px`;
    if (height) box.style.height = `${height}px`;
    picture.replaceWith(box);
  }
  return body.innerHTML;
}

const LINK = /\b(?:https?:\/\/|www\.)(?:(?!&quot;|&lt;|&gt;)[^\s])*/gi;

const withLinks = (text: string): string =>
  escapeHtml(text).replace(LINK, (found) => {
    // The end of a sentence is not the end of its address.
    const link = found.replace(/[.,;:!?)\]]+$/, '');
    const target = link.toLowerCase().startsWith('www.') ? `https://${link}` : link;
    return `<a href="${target}" target="_blank" rel="noopener noreferrer nofollow">${link}</a>${found.slice(link.length)}`;
  });

const folded = (html: string): string =>
  `<details class="earlier"><summary title="Show what this answers" aria-label="Show what this answers">•••</summary>${html}</details>`;

/** Plain text with its links, and what it answers folded away. */
export function textToHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  let from = lines.length;
  while (from > 0 && /^(>|\s*$)/.test(lines[from - 1] ?? '')) from--;
  const hasQuote = from > 0 && lines.slice(from).some((line) => line.startsWith('>'));
  const draw = (part: string[]) =>
    `<div class="plain">${withLinks(part.join('\n').trimEnd())}</div>`;
  return hasQuote ? draw(lines.slice(0, from)) + folded(draw(lines.slice(from))) : draw(lines);
}

/** Whether there are words between the start of the letter and the quote, or from the quote to the end. */
function hasWords(body: HTMLElement, quote: Element, side: 'before' | 'after'): boolean {
  const part = body.ownerDocument.createRange();
  part.selectNodeContents(body);
  if (side === 'before') part.setEndBefore(quote);
  else part.setStartAfter(quote);
  return part.cloneContents().textContent?.trim() !== '';
}

/** Folds away the letter that an answer carries at its end. One that is nothing else stays open. */
export function foldQuote(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const quote = [...body.querySelectorAll(QUOTES)].find(
    (one) =>
      !one.parentElement?.closest(QUOTES) &&
      // Thunderbird marks the line above the quote, and the quote follows it.
      (one.matches('.moz-cite-prefix') || !hasWords(body, one, 'after')),
  );
  if (!quote || !hasWords(body, quote, 'before')) return html;
  const box = body.ownerDocument.createElement('template');
  box.innerHTML = folded('');
  const details = box.content.firstElementChild as HTMLElement;
  const rest: ChildNode[] = [];
  for (let next: ChildNode | null = quote; next; next = next.nextSibling) rest.push(next);
  quote.before(details);
  details.append(...rest);
  return body.innerHTML;
}

/** Colors of its own mean that a letter counts on white paper. */
const hasColors = (html: string): boolean =>
  /\bbgcolor\s*=|\bbackground(-color)?\s*[:=]|[\s;"'{]color\s*[:=]/i.test(html);

/** Smaller than this nobody can read it, and it moves sideways instead. */
const SMALLEST = 0.5;

/** Draws a letter that was made for a wider page small enough to see all of it. */
export function fit(letter: Document): void {
  const { body, documentElement: page } = letter;
  body.style.zoom = '';
  const room = page.clientWidth;
  if (room > 0 && page.scrollWidth > room)
    body.style.zoom = String(Math.max(SMALLEST, room / page.scrollWidth));
}

export interface Paper {
  isDark: boolean;
  /** Pictures from the internet may load. */
  hasImages: boolean;
  /** The colors of the page around it, for a letter that has none of its own. */
  ink: string;
  link: string;
  /** Draws everything, also what the letter answers. */
  isWhole?: boolean;
}

/** The letter as a whole document, and whether it is on white paper. */
export function letterDocument(
  message: Pick<MessageDto, 'html' | 'text' | 'attachments'> & { id: string },
  paper: Paper,
): { document: string; isWhite: boolean } {
  const isWhite = message.html !== null && hasColors(message.html);
  const own = showPictures(message.html ?? '', message.id, message.attachments);
  const shown = paper.hasImages ? own : boxPictures(own);
  const body =
    message.html === null
      ? textToHtml(message.text ?? '')
      : paper.isWhole
        ? shown
        : foldQuote(shown);
  const ink = isWhite ? '#1a1a1a' : paper.ink;
  const link = isWhite ? '#0b57d0' : paper.link;
  const pictures = paper.hasImages ? "'self' https: data:" : "'self' data:";
  const document = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${pictures}">
<base target="_blank">
<style>
:root{color-scheme:${!isWhite && paper.isDark ? 'dark' : 'light'}}
html{overflow-x:auto;overflow-y:hidden}
body{box-sizing:border-box;width:fit-content;min-width:100%;margin:0;padding:${isWhite ? '16px' : '2px 0'};font:14px/1.6 system-ui,sans-serif;color:${ink};background:${isWhite ? '#fff' : 'transparent'};overflow-wrap:break-word}
img{max-width:100%;height:auto}
.runova_picture{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;max-width:100%;padding:2px 8px;overflow:hidden;border-radius:6px;background:rgba(128,128,128,.16);font:12px/1.3 system-ui,sans-serif;text-align:center}a{color:${link}}
pre,.plain{white-space:pre-wrap;font:inherit;margin:0}
blockquote{margin:8px 0 8px 2px;padding-left:12px;border-left:3px solid rgba(128,128,128,.45)}
p{margin:0 0 8px}
.earlier{margin-top:10px}.earlier>summary{display:inline-block;cursor:pointer;list-style:none;padding:0 10px;border-radius:999px;line-height:18px;font-size:11px;letter-spacing:1px;background:rgba(128,128,128,.22)}
.earlier>summary::-webkit-details-marker{display:none}.earlier[open]>summary{margin-bottom:8px}
</style></head><body>${body}</body></html>`;
  return { document, isWhite };
}
