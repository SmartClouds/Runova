import { bytes, type ReadAttachment, useMail, wordsOf } from '@runova/mail-ui';
import { useState } from 'react';
import { toast } from 'sonner';
import { Download, File, FileText, ImageIcon, Video, VolumeHigh } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { fileUrl } from './letter';

/** The server shows these in place. Everything else is only ever saved. */
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function FileIcon({ type }: { type: string }) {
  const [kind] = type.split('/');
  if (kind === 'image') return <ImageIcon />;
  if (kind === 'video') return <Video />;
  if (kind === 'audio') return <VolumeHigh />;
  return kind === 'text' || type === 'application/pdf' ? <FileText /> : <File />;
}

/** The files of a letter, with a small picture of the ones that are one. */
export function Files({ messageId, files }: { messageId: string; files: ReadAttachment[] }) {
  const { client } = useMail();
  const [shown, setShown] = useState<ReadAttachment | null>(null);
  if (files.length === 0) return null;
  const save = (file: ReadAttachment) =>
    client
      .save(`/mail/messages/${messageId}/attachments/${file.index}`, file.fileName)
      .catch((error: unknown) => toast.error(wordsOf(error)));

  return (
    <>
      <ul aria-label="Files" className="flex flex-wrap gap-2 pt-3">
        {files.map((file) => {
          const isPicture = PICTURES.has(file.contentType);
          return (
            <li
              key={file.index}
              className="relative flex h-14 w-60 max-w-full items-center gap-2.5 rounded-xl bg-foreground/[0.04] p-1.5 pr-2 ring-1 ring-inset ring-foreground/[0.07] transition-colors hover:bg-foreground/[0.07]"
            >
              <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-foreground/[0.06] text-muted-foreground [&_svg]:size-4">
                {isPicture ? (
                  <img
                    src={fileUrl(messageId, file.index, true)}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                ) : (
                  <FileIcon type={file.contentType} />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-label={`${isPicture ? 'Show' : 'Save'} ${file.fileName}`}
                  onClick={() => (isPicture ? setShown(file) : void save(file))}
                  className="block w-full cursor-pointer truncate text-left text-xs font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                >
                  {file.fileName}
                </button>
                <span className="text-[11px] text-muted-foreground">{bytes(file.size)}</span>
              </span>
              <Download aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </li>
          );
        })}
      </ul>
      <Dialog open={shown !== null} onOpenChange={(isOpen) => !isOpen && setShown(null)}>
        {shown ? (
          <DialogContent className="max-w-4xl">
            <DialogHeader className="pr-8">
              <DialogTitle className="truncate">{shown.fileName}</DialogTitle>
              <DialogDescription>{bytes(shown.size)}</DialogDescription>
            </DialogHeader>
            <div className="flex min-h-0 items-center justify-center overflow-hidden">
              <img
                src={fileUrl(messageId, shown.index, true)}
                alt={shown.fileName}
                className="max-h-full max-w-full rounded-lg object-contain"
              />
            </div>
            <DialogFooter>
              <Button onClick={() => void save(shown)}>
                <Download /> Save
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}
