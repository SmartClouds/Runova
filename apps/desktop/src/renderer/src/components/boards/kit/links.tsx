import { boardFileUrl } from '@shared/boards/bridge';
import { problemText } from '@shared/boards/model';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './dialog';

/** Where things are in the app, for the shared board files. The website has its own (E143). */

export const HOME = '#/boards';
export const WORK = '#/boards/work';
export const SEARCH = '#/boards/search';
export const TEAMS = '#/account?tab=teams';
export const teamHref = (_teamId: number): string => TEAMS;
export const cardHref = (boardId: number, cardId?: number): string =>
  `${HOME}/${boardId}${cardId === undefined ? '' : `?card=${cardId}`}`;
/** For the clipboard: the same card on the website, so it opens from anywhere. */
export const cardAddress = (boardId: number, cardId: number): string =>
  `https://runovahq.com/account/boards/${boardId}?card=${cardId}`;

/** To another page, or to a board from where there is no link to click. */
export const goTo = (href: string): void => {
  window.location.hash = href;
};

export const previewUrl = (attachmentId: number): string =>
  boardFileUrl(`/card-attachments/${attachmentId}/previews`);
/** The file's id is there for the cache only: another picture is another address. */
export const backgroundUrl = (boardId: number, fileId: number): string =>
  boardFileUrl(`/boards/${boardId}/backgrounds/current?v=${fileId}`);

interface FileProps {
  name: string;
  className?: string;
  children?: ReactNode;
  'aria-label'?: string;
}

/** A file of the server's, by its path there, to keep where the person says. */
export function DownloadLink({ path, name, ...props }: FileProps & { path: string }) {
  const [busy, setBusy] = useState(false);
  const keep = async () => {
    setBusy(true);
    const answer = await window.runova.boards.download({ path, name });
    setBusy(false);
    if (!answer.ok) toast.error(problemText(answer.problem));
    else if (answer.value) toast.success('Saved.', { description: answer.value.path });
  };
  return <button type="button" disabled={busy} onClick={() => void keep()} {...props} />;
}

/** A picture of a card, to see in full without leaving the app. */
export function PictureLink({ id, name, ...props }: FileProps & { id: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={`See ${name}`} onClick={() => setOpen(true)} {...props} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-fit max-w-[calc(100%-4rem)]">
          <div className="flex items-center gap-3 py-2 pr-2 pl-4">
            <DialogTitle className="min-w-0 flex-1 truncate font-medium text-sm">
              {name}
            </DialogTitle>
            <DialogClose />
          </div>
          <img
            src={previewUrl(id)}
            alt={name}
            className="min-h-0 max-h-[calc(100dvh-8rem)] min-w-64 object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** What is after the question mark of the address, and how to change it without leaving the page. */
export function useQuery(): [
  URLSearchParams,
  (how: 'push' | 'replace', change: (query: URLSearchParams) => void) => void,
] {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const now = useRef({ pathname, search, navigate });
  now.current = { pathname, search, navigate };
  const go = useCallback((how: 'push' | 'replace', change: (query: URLSearchParams) => void) => {
    const at = now.current;
    const query = new URLSearchParams(at.search);
    change(query);
    const next = query.toString();
    // Kept at once, so a second change before the page is drawn again builds on this one.
    at.search = next ? `?${next}` : '';
    void at.navigate(`${at.pathname}${at.search}`, { replace: how === 'replace' });
  }, []);
  return [useMemo(() => new URLSearchParams(search), [search]), go];
}
