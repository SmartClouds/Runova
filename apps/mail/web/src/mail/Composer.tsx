import { bytes, dateTime, useMail, wordsOf } from '@runova/mail-ui';
import { useQueryClient } from '@tanstack/react-query';
import {
  type DragEvent,
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import {
  ChevronUp,
  Clock,
  Compress,
  Ellipsis,
  Expand,
  Minus,
  Paperclip,
  Send,
  Spinner,
  Trash2,
  X,
} from '@/components/icons';
import { Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { isBlank, type Writing, withSignature } from './answer';
import { IconAction, ROOMY_NOTICE } from './bits';
import { type Opening, useCompose } from './compose';
import { refreshMail } from './data';
import { DraftKeeper } from './draftKeeper';
import { Editor, type TextHandle } from './Editor';
import { FileIcon } from './Files';
import { fileUrl } from './letter';
import { MessageFrame } from './MessageFrame';
import { isAddress } from './people';
import { preferences } from './preferences';
import { RecipientsField } from './RecipientsField';
import { fullDate, laterTimes } from './when';

/** Words people use for a file, in a letter that has none. */
const SPEAKS_OF_FILES = /\battach(ed|ment|ments|ing)?\b/i;

type Size = 'usual' | 'small' | 'big';

/** Where somebody writes a letter (E162). It saves itself, and nothing in it is lost by closing it. */
export default function Composer({
  opening,
  onReady,
  onClose,
  onRestart,
}: {
  opening: Opening;
  /** Hands over what saves and closes it, for whoever wants its place. */
  onReady: (close: () => Promise<boolean>) => void;
  onClose: () => void;
  /** Goes on with the same text as a new letter. */
  onRestart: (writing: Writing) => void;
}) {
  const { client, me } = useMail();
  const { edit } = useCompose();
  const queries = useQueryClient();
  const { identities } = opening;

  const [, redraw] = useReducer((times: number) => times + 1, 0);
  const [keeper] = useState(() => new DraftKeeper(client, opening.id, opening.draft, me.id));
  const [writing, setWriting] = useState(opening.draft.writing);
  const [size, setSize] = useState<Size>('usual');
  const [hasCopies, setHasCopies] = useState(writing.cc.length + writing.bcc.length > 0);
  const [loading, setLoading] = useState<string[]>([]);
  const [wrong, setWrong] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [isChoosingTime, setIsChoosingTime] = useState(false);
  const text = useRef<TextHandle>(null);
  const picker = useRef<HTMLInputElement>(null);

  const latest = useRef(writing);
  const change = useCallback(
    (part: Partial<Writing>) => {
      latest.current = { ...latest.current, ...part };
      setWriting(latest.current);
      setWrong(null);
      keeper.change(latest.current);
    },
    [keeper],
  );

  useEffect(() => {
    keeper.onChange = redraw;
    return () => {
      keeper.onChange = () => undefined;
    };
  }, [keeper]);

  const { copy, draft } = opening;
  const hasBegun = useRef(false);
  useEffect(() => {
    if (hasBegun.current) return;
    hasBegun.current = true;
    if (draft.isUnsaved) void keeper.save().catch(() => undefined);
    if (!copy) return;
    const name = copy.picturesOnly ? 'the pictures' : 'the files';
    setLoading((before) => [...before, name]);
    keeper
      .copyFiles(copy.messageId, copy.picturesOnly)
      .catch((error: unknown) => toast.error(wordsOf(error)))
      .finally(() => setLoading((before) => before.filter((one) => one !== name)));
  }, [keeper, copy, draft]);

  /** Closes it when everything is safe. What cannot be saved stays open, with the reason. */
  const close = useCallback(async (): Promise<boolean> => {
    try {
      await keeper.close();
    } catch (error) {
      const isSure = await confirmDialog({
        title: 'This letter is not saved',
        description: `${wordsOf(error)} This browser keeps a copy and tries again the next time you open your mail.`,
        confirmLabel: 'Close it anyway',
      });
      if (!isSure) return false;
    }
    onClose();
    void refreshMail(queries, client);
    return true;
  }, [keeper, onClose, queries, client]);
  useEffect(() => onReady(close), [onReady, close]);

  async function addFiles(files: File[], isInText: boolean) {
    for (const file of files) {
      setLoading((before) => [...before, file.name]);
      try {
        const added = await keeper.addFile(file, isInText);
        if (isInText) text.current?.addPicture(fileUrl(keeper.id, added.index, true), file.name);
      } catch (error) {
        toast.error(`${file.name}: ${wordsOf(error)}`);
      } finally {
        setLoading((before) => {
          const index = before.indexOf(file.name);
          return before.filter((_, one) => one !== index);
        });
      }
    }
  }

  async function discard() {
    const isSure =
      (isBlank(writing.html) && keeper.files.length === 0) ||
      (await confirmDialog({
        title: 'Throw this letter away?',
        description: 'Nobody can get it back after that.',
        confirmLabel: 'Throw away',
        variant: 'destructive',
      }));
    if (!isSure) return;
    try {
      await keeper.discard();
      onClose();
      void refreshMail(queries, client);
    } catch (error) {
      toast.error(wordsOf(error));
    }
  }

  /** What is missing, or a question somebody answers with no. */
  async function isFine(): Promise<boolean> {
    const people = [...writing.to, ...writing.cc, ...writing.bcc];
    const bad = people.find((person) => !isAddress(person.address));
    if (people.length === 0) return refuse('Say who it is for.');
    if (bad) return refuse(`${bad.address} is not an address.`);
    const body = new DOMParser().parseFromString(writing.html, 'text/html').body;
    const hasFiles = keeper.files.some((file) => !file.inline);
    if (!hasFiles && SPEAKS_OF_FILES.test(body.textContent ?? '')) {
      return confirmDialog({
        title: 'Send it without a file?',
        description: 'The text speaks of an attachment, and there is none.',
        confirmLabel: 'Send anyway',
      });
    }
    return (
      writing.subject.trim() !== '' ||
      confirmDialog({
        title: 'Send it without a subject?',
        description: 'Letters without one are easy to miss.',
        confirmLabel: 'Send anyway',
      })
    );
  }

  function refuse(words: string): boolean {
    setWrong(words);
    return false;
  }

  async function send(at?: number) {
    if (isSending || loading.length > 0 || !(await isFine())) return;
    setIsSending(true);
    try {
      const { undoSeconds } = preferences();
      await keeper.send(at ? { undoSeconds: 0, at } : { undoSeconds });
      onClose();
      void refreshMail(queries, client);
      sayItGoes(undoSeconds, at);
    } catch (error) {
      setIsSending(false);
      setWrong(wordsOf(error));
    }
  }

  function sayItGoes(undoSeconds: number, at?: number) {
    const back = async () => {
      try {
        await client.post(`/mail/drafts/${opening.id}/cancel`);
        edit(opening.id);
      } catch (error) {
        toast.error(wordsOf(error));
      }
      void refreshMail(queries, client);
    };
    const action = { label: 'Undo', onClick: () => void back() };
    if (at) toast(`It goes out ${dateTime(at)}.`, { action, duration: 10_000 });
    else if (undoSeconds > 0) toast('Sent.', { action, duration: undoSeconds * 1_000 });
    else toast('Sent.');
  }

  const title = writing.subject.trim() || (writing.isForward ? 'Forward' : 'New message');
  const drop = (event: DragEvent) => {
    setIsOver(false);
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    void addFiles([...event.dataTransfer.files], false);
  };
  const shownFiles = keeper.files.filter((file) => !file.inline);

  return (
    <div
      role="dialog"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void send();
        } else if (event.key === 'Escape' && !event.defaultPrevented) {
          void close();
        }
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
      }}
      onDrop={drop}
      className={cn(
        'fixed z-40 flex flex-col overflow-hidden bg-popover text-popover-foreground shadow-2xl shadow-black/30 ring-1 ring-foreground/10',
        'animate-in fade-in-0 slide-in-from-bottom-4 duration-200 motion-reduce:animate-none',
        size === 'small'
          ? 'bottom-0 right-4 w-80 max-w-[calc(100vw-2rem)] rounded-t-xl'
          : size === 'big'
            ? 'inset-0 md:inset-8 md:rounded-2xl lg:inset-x-24'
            : 'inset-0 md:inset-auto md:bottom-0 md:right-6 md:h-[min(40rem,calc(100dvh-5rem))] md:w-[38rem] md:rounded-t-2xl',
      )}
    >
      <header className="flex h-11 shrink-0 items-center gap-1 bg-foreground/[0.04] pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {size === 'small' ? (
            <button
              type="button"
              className="w-full cursor-pointer truncate text-left outline-none focus-visible:text-primary"
              onClick={() => setSize('usual')}
            >
              {title}
            </button>
          ) : (
            title
          )}
        </h2>
        <SaveState keeper={keeper} />
        <IconAction
          label={size === 'small' ? 'Open it again' : 'Make it small'}
          size="icon-sm"
          className="max-md:hidden"
          onClick={() => setSize(size === 'small' ? 'usual' : 'small')}
        >
          {size === 'small' ? <ChevronUp /> : <Minus />}
        </IconAction>
        <IconAction
          label={size === 'big' ? 'Usual size' : 'Make it big'}
          size="icon-sm"
          className="max-md:hidden"
          onClick={() => setSize(size === 'big' ? 'usual' : 'big')}
        >
          {size === 'big' ? <Compress /> : <Expand />}
        </IconAction>
        <IconAction label="Save and close" size="icon-sm" onClick={() => void close()}>
          <X />
        </IconAction>
      </header>
      {/* It stays there while it is small, so the text keeps its place and what can be undone. */}
      <div className={cn('flex min-h-0 flex-1 flex-col', size === 'small' && 'hidden')}>
        <Trouble
          keeper={keeper}
          onTheirs={async () => {
            const theirs = await keeper.takeTheirs();
            latest.current = theirs;
            setWriting(theirs);
            text.current?.replace(theirs.html);
          }}
          onRestart={() => {
            keeper.forgetHere();
            onRestart(writing);
          }}
        />
        <div className="shrink-0">
          {identities.length > 1 ? (
            <Line label="From">
              {(id) => (
                <select
                  id={id}
                  value={writing.from ?? ''}
                  onChange={(event) => {
                    const next = identities.find((one) => one.address === event.target.value);
                    const html = withSignature(writing.html, next);
                    text.current?.replace(html);
                    change({ from: event.target.value, html });
                  }}
                  className="h-7 min-w-0 flex-1 cursor-pointer bg-transparent text-[13px] outline-none [&>option]:bg-popover"
                >
                  {identities.map((one) => (
                    <option key={one.address} value={one.address}>
                      {one.name ? `${one.name} <${one.address}>` : one.address}
                    </option>
                  ))}
                </select>
              )}
            </Line>
          ) : null}
          <RecipientsField
            label="To"
            people={writing.to}
            autoFocus={writing.to.length === 0}
            onChange={(to) => change({ to })}
            end={
              hasCopies ? null : (
                <Button variant="ghost" size="xs" onClick={() => setHasCopies(true)}>
                  Cc, Bcc
                </Button>
              )
            }
          />
          {hasCopies ? (
            <>
              <RecipientsField label="Cc" people={writing.cc} onChange={(cc) => change({ cc })} />
              <RecipientsField
                label="Bcc"
                people={writing.bcc}
                onChange={(bcc) => change({ bcc })}
              />
            </>
          ) : null}
          <Line label="Subject" isHidden>
            {(id) => (
              <input
                id={id}
                value={writing.subject}
                placeholder="Subject"
                maxLength={1_000}
                onChange={(event) => change({ subject: event.target.value })}
                className="h-7 min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground/70"
              />
            )}
          </Line>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          <Editor
            html={opening.draft.writing.html}
            label="Text"
            handle={text}
            hasFocus={opening.draft.writing.to.length > 0}
            onChange={(html) => change({ html })}
            onFiles={(files, isInText) => void addFiles(files, isInText)}
            tools={
              <IconAction
                label="Attach files"
                size="icon-sm"
                className="shrink-0"
                onClick={() => picker.current?.click()}
              >
                <Paperclip />
              </IconAction>
            }
          />
          {writing.quote === null ? null : (
            <QuoteBelow
              id={keeper.id}
              html={writing.quote}
              files={keeper.files}
              onRemove={() => change({ quote: null })}
            />
          )}
        </div>
        {shownFiles.length + loading.length > 0 ? (
          <ul
            aria-label="Files"
            className="flex max-h-28 shrink-0 flex-wrap gap-1.5 overflow-y-auto px-4 py-2"
          >
            {shownFiles.map((file) => (
              <li
                key={file.index}
                className="flex h-7 max-w-full items-center gap-1.5 rounded-full bg-foreground/[0.06] pl-2.5 pr-1 text-xs [&_svg]:size-3 [&_svg]:shrink-0"
              >
                <FileIcon type={file.contentType} />
                <span className="truncate">{file.fileName}</span>
                <span className="shrink-0 text-muted-foreground">{bytes(file.size)}</span>
                <IconAction
                  label={`Remove ${file.fileName}`}
                  size="icon-xs"
                  className="size-5"
                  onClick={() =>
                    void keeper
                      .removeFile(file.index)
                      .catch((error: unknown) => toast.error(wordsOf(error)))
                  }
                >
                  <X />
                </IconAction>
              </li>
            ))}
            {loading.map((name, index) => (
              <li
                key={`${name} ${index}`}
                className="flex h-7 max-w-full items-center gap-1.5 rounded-full bg-foreground/[0.04] px-2.5 text-xs text-muted-foreground [&_svg]:size-3"
              >
                <Spinner className="animate-spin" />
                <span className="truncate">Adding {name}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {wrong ? (
          <p role="alert" className="shrink-0 px-4 pb-1 text-xs text-destructive">
            {wrong}
          </p>
        ) : null}
        <footer className="flex shrink-0 items-center gap-2 px-4 pb-4 pt-2">
          <div className="flex items-center gap-px">
            <Button
              className="rounded-r-none"
              disabled={isSending || loading.length > 0}
              onClick={() => void send()}
            >
              <Send /> {isSending ? 'Sending' : 'Send'}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label="Send later"
                  className="rounded-l-none px-2"
                  disabled={isSending || loading.length > 0}
                >
                  <ChevronUp className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top" className="w-72">
                {laterTimes().map(({ label, at }) => (
                  <DropdownMenuItem key={label} onSelect={() => void send(at)}>
                    <Clock /> {label}
                    <span className="ml-auto pl-4 text-xs text-muted-foreground">
                      {fullDate(at)}
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setIsChoosingTime(true)}>
                  <Clock /> Choose a time
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <IconAction
            label="Throw away"
            className="ml-auto"
            disabled={isSending}
            onClick={() => void discard()}
          >
            <Trash2 />
          </IconAction>
        </footer>
      </div>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Choose files"
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])], false);
          event.target.value = '';
        }}
      />
      {isOver ? (
        <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl bg-primary/15 text-sm font-medium text-primary ring-2 ring-inset ring-primary/50 backdrop-blur-sm">
          Drop files to attach them
        </div>
      ) : null}
      {isChoosingTime ? (
        <TimeDialog
          onClose={() => setIsChoosingTime(false)}
          onChosen={(at) => {
            setIsChoosingTime(false);
            void send(at);
          }}
        />
      ) : null}
    </div>
  );
}

/** One line above the text, with the same edge as the people. */
function Line({
  label,
  isHidden = false,
  children,
}: {
  label: string;
  isHidden?: boolean;
  children: (id: string) => ReactNode;
}) {
  const id = `composer-${label.toLowerCase()}`;
  return (
    <div className="flex items-center gap-2 border-b border-foreground/[0.08] px-4 py-1.5">
      <label
        htmlFor={id}
        className={isHidden ? 'sr-only' : 'w-9 shrink-0 text-xs text-muted-foreground'}
      >
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function SaveState({ keeper }: { keeper: DraftKeeper }) {
  const words = {
    saved: keeper.isNew ? '' : 'Saved',
    waiting: '',
    saving: 'Saving',
    failed: 'Not saved yet',
    conflict: 'Not saved',
    gone: '',
  }[keeper.state];
  return (
    <span
      role="status"
      title={keeper.problem ?? undefined}
      className={cn(
        'shrink-0 pr-1 text-[11px]',
        keeper.problem ? 'text-warning' : 'text-muted-foreground',
      )}
    >
      {words}
    </span>
  );
}

/** The draft is not what it was: another device changed it, sent it or threw it away. */
function Trouble({
  keeper,
  onTheirs,
  onRestart,
}: {
  keeper: DraftKeeper;
  onTheirs: () => Promise<void>;
  onRestart: () => void;
}) {
  const [isBusy, setIsBusy] = useState(false);
  async function run(does: () => Promise<void>) {
    setIsBusy(true);
    try {
      await does();
    } catch (error) {
      toast.error(wordsOf(error));
    } finally {
      setIsBusy(false);
    }
  }
  if (keeper.state === 'conflict') {
    return (
      <Notice
        role="alert"
        tone="warning"
        size="sm"
        className={cn(ROOMY_NOTICE, 'm-2')}
        action={
          <>
            <Button
              size="xs"
              variant="soft"
              disabled={isBusy}
              onClick={() => void run(() => keeper.keepMine())}
            >
              Keep this one
            </Button>
            <Button size="xs" variant="soft" disabled={isBusy} onClick={() => void run(onTheirs)}>
              Take the other one
            </Button>
          </>
        }
      >
        This draft was changed on another device.
      </Notice>
    );
  }
  if (keeper.state === 'gone') {
    return (
      <Notice
        role="alert"
        tone="warning"
        size="sm"
        className={cn(ROOMY_NOTICE, 'm-2')}
        action={
          <Button size="xs" variant="soft" onClick={onRestart}>
            Go on as a new letter
          </Button>
        }
      >
        This draft was sent or thrown away on another device. What you write is not saved.
      </Notice>
    );
  }
  return null;
}

/** The letter this one answers, which goes along as it came. */
function QuoteBelow({
  id,
  html,
  files,
  onRemove,
}: {
  id: string;
  html: string;
  files: DraftKeeper['files'];
  onRemove: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="shrink-0 px-4 pb-3">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={isOpen ? 'Hide the letter below' : 'Show the letter below'}
          aria-expanded={isOpen}
          className="w-9 bg-foreground/[0.07]"
          onClick={() => setIsOpen(!isOpen)}
        >
          <Ellipsis />
        </Button>
        {isOpen ? (
          <Button variant="ghost" size="xs" onClick={onRemove}>
            Leave it out
          </Button>
        ) : null}
      </div>
      {isOpen ? (
        <div className="pt-2">
          <QuoteFrame id={id} html={html} files={files} />
        </div>
      ) : null}
    </div>
  );
}

function QuoteFrame({
  id,
  html,
  files,
}: {
  id: string;
  html: string;
  files: DraftKeeper['files'];
}) {
  const [letter, setLetter] = useState({ id, html, text: null, attachments: files });
  if (letter.html !== html || letter.attachments !== files)
    setLetter({ id, html, text: null, attachments: files });
  return <MessageFrame title="The letter below" letter={letter} hasImages={false} isWhole />;
}

/** Half an hour from now, to the next five minutes, as the field writes it. */
const soon = (): string => {
  const at = new Date(Math.ceil((Date.now() + 30 * 60_000) / 300_000) * 300_000);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function TimeDialog({
  onChosen,
  onClose,
}: {
  onChosen: (at: number) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(soon);
  const at = new Date(value).getTime();
  const isAhead = at > Date.now();
  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (isAhead) onChosen(at);
  }
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Send later</DialogTitle>
          <DialogDescription>
            The server sends it, also when this computer is off. Until then it is in Drafts.
          </DialogDescription>
        </DialogHeader>
        <form id="send-later" onSubmit={submit} className="space-y-1.5">
          <Input
            type="datetime-local"
            aria-label="Day and time"
            value={value}
            required
            onChange={(event) => setValue(event.target.value)}
          />
          {isAhead ? null : (
            <p role="alert" className="px-1 text-xs text-destructive">
              Choose a time that is still to come.
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="send-later" disabled={!isAhead}>
            Send then
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
