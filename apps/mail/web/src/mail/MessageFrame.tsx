import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsDark } from '../theme';
import { useCompose } from './compose';
import { fit, letterDocument } from './letter';
import { readPeople } from './people';

type Letter = Parameters<typeof letterDocument>[0];

const colorOf = (name: string): string =>
  `hsl(${getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '0 0% 50%'})`;

/**
 * Draws a letter in a frame of its own (E162), where nothing of it can run, reach the page, or draw over
 * it. The frame is as high as what is in it.
 */
export function MessageFrame({
  title,
  letter,
  hasImages,
  isWhole = false,
}: {
  title: string;
  letter: Letter;
  hasImages: boolean;
  /** Draws what the letter answers as well, and not behind a press. */
  isWhole?: boolean;
}) {
  const { write } = useCompose();
  const isDark = useIsDark();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(60);
  const { document: content, isWhite } = useMemo(
    () =>
      letterDocument(letter, {
        ...{ isDark, hasImages, isWhole },
        ...{ ink: colorOf('--foreground'), link: colorOf('--primary') },
      }),
    [letter, isDark, hasImages, isWhole],
  );

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let watch: ResizeObserver | undefined;
    function begin() {
      const inside = element?.contentDocument;
      if (!inside?.body) return;
      const measure = () => {
        fit(inside);
        setHeight(Math.ceil(inside.documentElement.getBoundingClientRect().height));
      };
      watch?.disconnect();
      watch = new ResizeObserver(measure);
      watch.observe(inside.body);
      measure();
      inside.addEventListener('click', press);
      inside.addEventListener('keydown', pass);
    }
    function press(event: MouseEvent) {
      // The frame has a window of its own, so its elements are not `Element` out here.
      const link = (event.target as Element | null)?.closest?.('a[href^="mailto:" i]');
      if (!link) return;
      event.preventDefault();
      const [address = ''] = (link.getAttribute('href') ?? '').slice('mailto:'.length).split('?');
      write(readPeople(safely(address)));
    }
    // A press into the letter takes the focus along, and the keys should still work.
    function pass(event: KeyboardEvent) {
      const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey, metaKey, altKey, shiftKey }),
      );
    }
    element.addEventListener('load', begin);
    begin();
    return () => {
      element.removeEventListener('load', begin);
      watch?.disconnect();
    };
  }, [write]);

  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={content}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      style={{ height, colorScheme: isDark && !isWhite ? 'dark' : 'light' }}
      className={`block w-full ${isWhite ? 'rounded-lg bg-white' : 'bg-transparent'}`}
    />
  );
}

function safely(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
