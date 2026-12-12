import {
  Download,
  ExternalLink,
  FileText,
  ImageUp,
  Link2,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Trash2,
} from 'lucide-react';
import { type DragEvent, type ReactNode, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import {
  BOARD_LIMITS,
  type BoardCard,
  type CardAttachment,
  type CardStore,
  downloadUrl,
  localProblem,
  previewUrl,
  problemText,
  uploadFile,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput, FilePicker } from '../fields';
import { bytes, relativeTime } from '../ui';
import { useConfirm } from './Confirm';
import { useBoardTools } from './context';
import { PartLabel } from './parts';
import { Section } from './Section';

/** Sends files one after another and says how it goes. */
export function useUploads(cardStore: CardStore) {
  const [sending, setSending] = useState<string[]>([]);
  const send = async (files: readonly File[]) => {
    setSending((before) => [...before, ...files.map((file) => file.name)]);
    for (const file of files) {
      const answer =
        file.size > BOARD_LIMITS.fileBytes
          ? {
              ok: false as const,
              problem: localProblem(`"${file.name}" is over ${bytes(BOARD_LIMITS.fileBytes)}.`),
            }
          : await uploadFile(cardStore.cardId, file);
      setSending((before) => {
        const at = before.indexOf(file.name);
        return before.filter((_, index) => index !== at);
      });
      if (answer.ok) cardStore.uploaded(answer.value);
      else toast(problemText(answer.problem), { tone: 'problem' });
    }
  };
  return { sending, send };
}

/** Only web addresses become links, whatever an attachment says. */
const webUrl = (url: string): string | null => {
  try {
    const { protocol, href } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? href : null;
  } catch {
    return null;
  }
};

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** The popover a file or a link is added from. */
export function AttachForm({
  cardStore,
  onFiles,
  onDone,
}: {
  cardStore: CardStore;
  onFiles: (files: File[]) => void;
  onDone: () => void;
}) {
  const ids = { url: useId(), name: useId() };
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [wrong, setWrong] = useState(false);
  return (
    <div className="space-y-4">
      <div>
        <PartLabel>From this device</PartLabel>
        <FilePicker
          label="Choose files"
          onPick={(files) => {
            onDone();
            onFiles(files);
          }}
        />
        <p className="mt-1.5 text-muted-foreground text-xs">
          Up to {bytes(BOARD_LIMITS.fileBytes)} each. You can also drop files on the card, or paste
          a picture.
        </p>
      </div>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          const address = webUrl(/^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`);
          if (!url.trim() || !address) {
            setWrong(true);
            return;
          }
          void cardStore.addLink(address, name.trim());
          onDone();
        }}
      >
        <div>
          <PartLabel htmlFor={ids.url}>A link</PartLabel>
          <AppInput
            id={ids.url}
            inputMode="url"
            placeholder="example.com/brief"
            value={url}
            aria-invalid={wrong || undefined}
            onChange={(event) => {
              setUrl(event.target.value.trim());
              setWrong(false);
            }}
          />
          {wrong && (
            <p role="alert" className="mt-1 text-destructive text-xs">
              That is not a web address.
            </p>
          )}
        </div>
        <div>
          <PartLabel htmlFor={ids.name}>What to call it</PartLabel>
          <AppInput
            id={ids.name}
            placeholder="Its address, if left empty"
            value={name}
            maxLength={BOARD_LIMITS.fileName}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm" disabled={!url}>
          Add the link
        </Button>
      </form>
    </div>
  );
}

/** Takes files dropped anywhere on what is inside it. */
export function FileDrop({
  disabled,
  onFiles,
  children,
  className,
}: {
  disabled: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
  className?: string;
}) {
  const [over, setOver] = useState(0);
  const hasFiles = (event: DragEvent) => !disabled && event.dataTransfer.types.includes('Files');
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is an extra; the same is done from "File or link"
    <div
      className={cn('relative', className)}
      onDragEnter={(event) => hasFiles(event) && setOver((depth) => depth + 1)}
      onDragLeave={(event) => hasFiles(event) && setOver((depth) => Math.max(0, depth - 1))}
      onDragOver={(event) => hasFiles(event) && event.preventDefault()}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(0);
        onFiles([...event.dataTransfer.files]);
      }}
      onPaste={(event) => {
        // A picture on the clipboard. Text is for the field it is pasted into.
        const files = [...event.clipboardData.files];
        if (disabled || files.length === 0) return;
        event.preventDefault();
        onFiles(files);
      }}
    >
      {children}
      {over > 0 && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-box bg-card/90 ring-2 ring-primary ring-inset">
          <p className="flex items-center gap-2 font-medium">
            <ImageUp className="size-5 text-primary" aria-hidden />
            Let go to add it to the card
          </p>
        </div>
      )}
    </div>
  );
}

function Attachment({
  file,
  card,
  cardStore,
  writable,
}: {
  file: CardAttachment;
  card: BoardCard;
  cardStore: CardStore;
  writable: boolean;
}) {
  const { store } = useBoardTools();
  const { ask, dialog } = useConfirm();
  const [name, setName] = useState<string | null>(null);
  const escaped = useRef(false);
  const picture = file.previewWidth !== null;
  const link = file.url === null ? null : webUrl(file.url);
  const href = file.url === null ? downloadUrl(file.id) : link;
  const save = () => {
    const next = name?.trim();
    setName(null);
    if (!escaped.current && next && next !== file.name)
      void cardStore.renameAttachment(file.id, next);
    escaped.current = false;
  };
  return (
    <li className="group/file flex items-center gap-3 rounded-inner bg-foreground/[0.03] p-2 ring-1 ring-foreground/[0.07] ring-inset">
      <a
        href={(picture ? previewUrl(file.id) : href) ?? undefined}
        target="_blank"
        rel="noopener noreferrer nofollow"
        aria-label={picture ? `See ${file.name}` : `Open ${file.name}`}
        className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-inner bg-foreground/[0.05] text-muted-foreground transition-shadow hover:ring-2 hover:ring-foreground/30"
      >
        {picture ? (
          <img src={previewUrl(file.id)} alt="" loading="lazy" className="size-full object-cover" />
        ) : file.url === null ? (
          <FileText className="size-5" aria-hidden />
        ) : (
          <Link2 className="size-5" aria-hidden />
        )}
      </a>
      <div className="min-w-0 flex-1">
        {name === null ? (
          <p className="truncate font-medium text-sm">{file.name}</p>
        ) : (
          <AppInput
            aria-label="Name"
            className="h-7"
            value={name}
            maxLength={BOARD_LIMITS.fileName}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save();
              if (event.key === 'Escape') {
                event.stopPropagation();
                escaped.current = true;
                setName(null);
              }
            }}
          />
        )}
        <p className="truncate text-muted-foreground text-xs">
          {file.url === null ? bytes(file.size) : hostOf(file.url)}
          {card.coverFileId === file.id && ', the cover'}
          {`, ${relativeTime(file.createdAt)}`}
          {file.createdByName && ` by ${file.createdByName}`}
        </p>
      </div>
      {href && (
        <a
          href={href}
          {...(file.url === null
            ? { download: file.name }
            : { target: '_blank', rel: 'noopener noreferrer nofollow' })}
          aria-label={
            file.url === null ? `Download ${file.name}` : `Open ${file.name} in a new tab`
          }
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
        >
          {file.url === null ? (
            <Download className="size-4" aria-hidden />
          ) : (
            <ExternalLink className="size-4" aria-hidden />
          )}
        </a>
      )}
      {writable && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Actions for ${file.name}`}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {picture && (
              <DropdownMenuItem
                onSelect={() =>
                  void store.patchCard(
                    card.id,
                    card.coverFileId === file.id
                      ? { coverFileId: null }
                      : { coverFileId: file.id, coverColor: null },
                  )
                }
              >
                <ImageUp aria-hidden />
                {card.coverFileId === file.id ? 'Take it off the cover' : 'Make it the cover'}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setTimeout(() => setName(file.name), 0)}>
              <Pencil aria-hidden />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              danger
              onSelect={async () => {
                const yes = await ask({
                  title: `Delete "${file.name}"?`,
                  text: 'It goes for everyone, and this can not be undone.',
                  confirm: 'Delete it',
                  danger: true,
                });
                if (yes) void cardStore.deleteAttachment(file.id);
              }}
            >
              <Trash2 aria-hidden />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {dialog}
    </li>
  );
}

export function CardFiles({
  files,
  sending,
  card,
  cardStore,
  writable,
}: {
  files: CardAttachment[];
  sending: string[];
  card: BoardCard;
  cardStore: CardStore;
  writable: boolean;
}) {
  if (files.length === 0 && sending.length === 0) return null;
  return (
    <Section icon={<Paperclip />} title="Files and links">
      <ul className="space-y-2">
        {sending.map((name, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: two files can have one name
            key={`${name}-${index}`}
            className="flex items-center gap-3 rounded-inner bg-foreground/[0.03] p-2 text-muted-foreground text-sm ring-1 ring-foreground/[0.07] ring-inset"
          >
            <span className="grid h-12 w-16 place-items-center">
              <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
            </span>
            <span className="min-w-0 truncate" role="status">
              Sending {name}…
            </span>
          </li>
        ))}
        {files.map((file) => (
          <Attachment
            key={file.id}
            file={file}
            card={card}
            cardStore={cardStore}
            writable={writable}
          />
        ))}
      </ul>
    </Section>
  );
}
