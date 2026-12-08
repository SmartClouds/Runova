import { coreErrorMessage } from '@shared/coreErrors';
import type { SiteFileChangeInfo } from '@shared/deploySiteFilesTypes';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, PillTabs } from '@/components/pageKit';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { type DiffLine, diffLines } from '@/lib/aiAccess/lineDiff';
import { cn } from '@/lib/utils';
import { CODE_WELL } from '../../security/SecurityCard';
import { FILES_TEXT } from './text';

/** Past this many line pairs the diff table would take too long, so the file is shown whole. */
const MAX_DIFF_CELLS = 2_000_000;

const LINE_TONE: Record<DiffLine['kind'], string> = {
  same: 'text-muted-foreground',
  added: 'bg-success/10 text-foreground',
  removed: 'bg-destructive/10 text-foreground line-through decoration-destructive/40',
};

const MARK: Record<DiffLine['kind'], string> = { same: ' ', added: '+', removed: '-' };

function lineCount(text: string): number {
  let count = 1;
  for (const char of text) if (char === '\n') count += 1;
  return count;
}

/**
 * The start of a changed file as text (T032), read-only. A file changed since the release shows
 * what changed against the copy the release kept. Everything is plain text: React escapes it, so
 * markup in a planted file is only ever its characters.
 */
export function FilePreviewDialog({
  serverId,
  siteId,
  change,
  onClose,
}: {
  serverId: string;
  siteId: string;
  change: SiteFileChangeInfo;
  onClose: () => void;
}): React.JSX.Element {
  const [view, setView] = useState<'diff' | 'whole'>('diff');
  const preview = useQuery({
    queryKey: [
      'deploy',
      'siteFiles',
      serverId,
      siteId,
      'preview',
      change.source,
      change.container,
      change.path,
    ],
    queryFn: () =>
      window.runova.deploySiteFiles.preview({
        serverId,
        siteId,
        source: change.source,
        path: change.path,
        ...(change.container ? { container: change.container } : {}),
      }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const data = preview.data;
  const text = data?.text ?? '';
  const original = data?.original;
  const comparable =
    original !== undefined &&
    data?.text !== undefined &&
    lineCount(original) * lineCount(text) <= MAX_DIFF_CELLS;
  const showDiff = comparable && view === 'diff';

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="break-all font-mono text-sm">{change.path}</DialogTitle>
          <DialogDescription>
            {change.container ? FILES_TEXT.inContainer(change.container) : 'In the release folder'}
            {data ? `, ${data.size.toLocaleString()} bytes` : ''}
          </DialogDescription>
        </DialogHeader>
        {preview.isPending ? (
          <div aria-busy="true" className="space-y-1.5">
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ) : preview.isError || !data ? (
          <Notice tone="destructive">{coreErrorMessage(preview.error)}</Notice>
        ) : (
          <div className="space-y-2">
            {data.problem && <Notice tone="warning">{data.problem}</Notice>}
            {data.binary && <Notice tone="neutral">{FILES_TEXT.binary}</Notice>}
            {data.truncated && (
              <p className="text-xs text-muted-foreground">{FILES_TEXT.truncated}</p>
            )}
            {change.kind === 'changed' && data.text !== undefined && original === undefined && (
              <p className="text-xs text-muted-foreground">{FILES_TEXT.noOriginal}</p>
            )}
            {original !== undefined && data.text !== undefined && !comparable && (
              <p className="text-xs text-muted-foreground">{FILES_TEXT.tooLongToCompare}</p>
            )}
            {comparable && (
              <PillTabs
                id="site-file-view"
                label="How to show the file"
                kind="toggle"
                value={view}
                onChange={setView}
                items={[
                  { value: 'diff', label: FILES_TEXT.diff },
                  { value: 'whole', label: FILES_TEXT.whole },
                ]}
              />
            )}
            {showDiff ? (
              <div className={cn(CODE_WELL, 'max-h-[60vh] p-0 py-2')}>
                {diffLines(original ?? '', text).map((line, index) => (
                  <div
                    // Lines repeat, so their place is what tells them apart.
                    key={index}
                    data-kind={line.kind}
                    className={cn('flex whitespace-pre px-3', LINE_TONE[line.kind])}
                  >
                    <span aria-hidden className="w-4 shrink-0 select-none opacity-60">
                      {MARK[line.kind]}
                    </span>
                    <span>{line.text}</span>
                  </div>
                ))}
              </div>
            ) : (
              (data.text !== undefined || original !== undefined) && (
                <pre className={cn(CODE_WELL, 'max-h-[60vh] whitespace-pre')}>
                  {data.text ?? original}
                </pre>
              )
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
