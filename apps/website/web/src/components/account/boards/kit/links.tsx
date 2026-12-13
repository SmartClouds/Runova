import { type ComponentProps, useCallback, useMemo, useSyncExternalStore } from 'react';

/** Where things are on the website, for the shared board files. The app has its own (E143). */

export const HOME = '/account/boards';
export const WORK = '/account/boards/work';
export const SEARCH = '/account/boards/search';
export const TEAMS = '/account/teams';
export const teamHref = (teamId: number): string => `${TEAMS}/${teamId}`;
export const cardHref = (boardId: number, cardId?: number): string =>
  `${HOME}/${boardId}${cardId === undefined ? '' : `?card=${cardId}`}`;
/** For the clipboard, so it opens from anywhere. */
export const cardAddress = (boardId: number, cardId: number): string =>
  `${window.location.origin}${cardHref(boardId, cardId)}`;

/** To another page, or to a board from where there is no link to click. */
export const goTo = (href: string): void => window.location.assign(href);

export const previewUrl = (attachmentId: number): string =>
  `/api/v1/card-attachments/${attachmentId}/previews`;
/** The file's id is there for the browser's cache only: another picture is another address. */
export const backgroundUrl = (boardId: number, fileId: number): string =>
  `/api/v1/boards/${boardId}/backgrounds/current?v=${fileId}`;

/** A file of the server's, by its path there, to keep under a name. */
export function DownloadLink({
  path,
  name,
  ...props
}: Omit<ComponentProps<'a'>, 'href' | 'download'> & { path: string; name: string }) {
  return <a href={`/api/v1${path}`} download={name} {...props} />;
}

/** A picture of a card, to see in full. */
export function PictureLink({
  id,
  name,
  ...props
}: Omit<ComponentProps<'a'>, 'href' | 'id'> & { id: number; name: string }) {
  return (
    <a
      href={previewUrl(id)}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={`See ${name}`}
      {...props}
    />
  );
}

const CHANGED = 'runova:query';
const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(CHANGED, listener);
  };
};
const read = () => window.location.search;

/** What is after the question mark of the address, and how to change it without leaving the page. */
export function useQuery(): [
  URLSearchParams,
  (how: 'push' | 'replace', change: (query: URLSearchParams) => void) => void,
] {
  const text = useSyncExternalStore(subscribe, read, () => '');
  const go = useCallback((how: 'push' | 'replace', change: (query: URLSearchParams) => void) => {
    const query = new URLSearchParams(read());
    change(query);
    const next = query.toString();
    const address = `${window.location.pathname}${next ? `?${next}` : ''}`;
    if (how === 'push') window.history.pushState(null, '', address);
    else window.history.replaceState(null, '', address);
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return [useMemo(() => new URLSearchParams(text), [text]), go];
}
