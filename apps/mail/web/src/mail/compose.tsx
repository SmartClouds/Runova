import {
  type DraftDto,
  type IdentityDto,
  keyOf,
  MailClient,
  type Person,
  useMail,
  wordsOf,
} from '@runova/mail-ui';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { type AnswerKind, answerTo, newLetter } from './answer';
import { messageQuery } from './data';
import { type Draft, draftOf, forgetUnsaved, unsavedOf } from './draftKeeper';

// The editor is bigger than the rest of the webmail, so it comes when somebody writes.
const Composer = lazy(() => import('./Composer'));

export interface Compose {
  /** A new letter, to nobody yet or to these people. */
  write: (to?: Person[]) => void;
  answer: (messageId: string, kind: AnswerKind) => void;
  /** Goes on with a draft. */
  edit: (draftId: string) => void;
}

const ComposeContext = createContext<Compose | null>(null);

export function useCompose(): Compose {
  const compose = useContext(ComposeContext);
  if (!compose) throw new Error('This needs a ComposeProvider around it.');
  return compose;
}

/** What the composer opens with. */
export interface Opening {
  id: string;
  draft: Draft;
  identities: IdentityDto[];
  /** The letter whose files or pictures go along, once. */
  copy?: { messageId: string; picturesOnly: boolean };
  /** It was never saved, so it has to be now. */
  isUnsaved?: boolean;
}

/** One letter is written at a time. Opening another one saves the one before. */
export function ComposeProvider({ children }: { children: ReactNode }) {
  const { client, me } = useMail();
  const queries = useQueryClient();
  const [opening, setOpening] = useState<Opening | null>(null);
  /** Saves the open letter, and says whether another one can take its place. */
  const closeOpen = useRef<() => Promise<boolean>>(async () => true);

  const start = useCallback(
    async (begin: (identities: IdentityDto[]) => Promise<Opening> | Opening) => {
      try {
        const identities = await readIdentities(queries, client);
        if (identities.length === 0) {
          toast.error('You have no address to write from. An admin can give you one.');
          return;
        }
        const next = await begin(identities);
        if (await closeOpen.current()) setOpening(next);
      } catch (error) {
        toast.error(wordsOf(error));
      }
    },
    [queries, client],
  );

  const compose = useMemo<Compose>(
    () => ({
      write: (to) =>
        void start((identities) => ({
          id: crypto.randomUUID(),
          draft: { writing: newLetter(identities, to), version: 0, files: [] },
          identities,
        })),
      answer: (messageId, kind) =>
        void start(async (identities) => {
          const message = await queries.fetchQuery(messageQuery(client, messageId, true));
          const writing = answerTo(message, kind, identities);
          const hasFiles =
            kind === 'forward'
              ? message.attachments.length > 0
              : message.attachments.some(
                  (file) => file.contentId && /["']cid:/i.test(writing.quote ?? ''),
                );
          return {
            id: crypto.randomUUID(),
            draft: { writing, version: 0, files: [] },
            identities,
            ...(hasFiles && { copy: { messageId, picturesOnly: kind !== 'forward' } }),
          };
        }),
      edit: (draftId) =>
        void start(async (identities) => ({
          id: draftId,
          draft: draftOf(await client.get<DraftDto>(`/mail/drafts/${draftId}`)),
          identities,
        })),
    }),
    [start, queries, client],
  );

  // What was typed and not saved before the page went away comes back by itself.
  const hasLooked = useRef(false);
  useEffect(() => {
    if (hasLooked.current) return;
    hasLooked.current = true;
    const found = unsavedOf(me.id);
    if (!found) return;
    forgetUnsaved();
    const { id, writing, version, files } = found;
    void start((identities) => ({
      id,
      draft: { writing, version, files },
      identities,
      isUnsaved: true,
    }));
  }, [me.id, start]);

  return (
    <ComposeContext.Provider value={compose}>
      {children}
      {opening ? (
        <Suspense fallback={null}>
          <Composer
            key={opening.id}
            opening={opening}
            onReady={(close) => {
              closeOpen.current = close;
            }}
            onClose={() => {
              closeOpen.current = async () => true;
              setOpening(null);
            }}
            onRestart={(writing) =>
              setOpening({
                id: crypto.randomUUID(),
                draft: { writing, version: 0, files: [] },
                identities: opening.identities,
                isUnsaved: true,
              })
            }
          />
        </Suspense>
      ) : null}
    </ComposeContext.Provider>
  );
}

const readIdentities = (queries: QueryClient, client: MailClient): Promise<IdentityDto[]> =>
  queries.fetchQuery({
    queryKey: keyOf(client, '/mail/identities'),
    queryFn: () => client.get<IdentityDto[]>('/mail/identities'),
    staleTime: 60_000,
  });
