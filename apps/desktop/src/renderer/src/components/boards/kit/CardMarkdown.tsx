import { mentionsToMarkdown } from '@shared/boards/mentions';
import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';

interface TextNode {
  type: string;
  value?: string;
  children?: TextNode[];
}

/** A line break is a line break: people write cards as they would write a message. */
function breaks() {
  const walk = (node: TextNode): void => {
    if (!node.children) return;
    node.children = node.children.flatMap((child): TextNode[] => {
      walk(child);
      if (child.type !== 'text' || !child.value?.includes('\n')) return [child];
      return child.value
        .split('\n')
        .flatMap((value, index): TextNode[] => [
          ...(index > 0 ? [{ type: 'break' }] : []),
          ...(value ? [{ type: 'text', value }] : []),
        ]);
    });
  };
  return (tree: unknown) => walk(tree as TextNode);
}

const outside = { target: '_blank', rel: 'noopener noreferrer nofollow' } as const;

const PARTS: Components = {
  a: ({ href, children }) => (
    <a href={href} {...outside}>
      {children}
    </a>
  ),
  // The app loads nothing from elsewhere, so a picture is a link that opens in the browser.
  img: ({ src, alt }) =>
    typeof src === 'string' ? (
      <a href={src} {...outside}>
        {alt || 'A picture'}
      </a>
    ) : null,
};

/** Text from a card, rendered. It can hold nothing that runs: HTML in it stays text or goes. */
export const CardMarkdown = memo(function CardMarkdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <div className={cn('card-text', className)}>
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, breaks]} components={PARTS}>
        {mentionsToMarkdown(text)}
      </ReactMarkdown>
    </div>
  );
});
