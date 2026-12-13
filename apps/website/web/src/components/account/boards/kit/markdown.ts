import { mentionsToMarkdown } from '@boards-shared/mentions';
import createDOMPurify, { type DOMPurify } from 'dompurify';
import { Marked } from 'marked';

// A line break is a line break: people write cards as they would write a message.
const marked = new Marked({ gfm: true, breaks: true, async: false });
let purifier: DOMPurify | null = null;

/** Its own instance, since these rules would otherwise hold for the admin's preview too. */
function purify(): DOMPurify {
  if (purifier) return purifier;
  purifier = createDOMPurify(window);
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
    // Only the boxes Markdown itself makes for `- [x]`, which can not be clicked.
    if (node.tagName === 'INPUT') {
      if (node.getAttribute('type') !== 'checkbox') node.remove();
      else node.setAttribute('disabled', '');
    }
  });
  return purifier;
}

/**
 * Markdown from a card or a comment, as HTML that can do nothing: no scripts, and no class, style
 * or id either, since a teammate's text could use those to lay something over the page.
 */
export function cardMarkdown(markdown: string): string {
  if (typeof window === 'undefined') return '';
  const html = marked.parse(mentionsToMarkdown(markdown)) as string;
  return purify().sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_ATTR: ['style', 'class', 'id', 'name', 'title', 'tabindex', 'accesskey'],
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'dialog', 'audio', 'video'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}
