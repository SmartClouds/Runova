import type {
  ChecklistContainer,
  ChecklistIgnoreInfo,
  ChecklistItem,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { useState } from 'react';
import { toast } from 'sonner';
import { Code, Copy, Eye, EyeOff, Lock } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { CODE_WELL } from '../SecurityCard';
import { STATUS_WORD } from './fixes';
import { IGNORED_FADE, STATUS_ICON, STATUS_TILE } from './status';

/**
 * The containers behind a container item (T040), worst first: each with the app it belongs to,
 * one sentence on the risk, and what to do. A Runova app's public port binds to 127.0.0.1 from
 * here; everything else shows the compose lines to change where it was started. Any of them can be
 * ignored with a reason, and then reads faded with that reason.
 */
export function ContainerRows({
  item,
  admin,
  fixing,
  onBind,
  onIgnore,
  onUnignore,
}: {
  item: ChecklistItem;
  admin: boolean;
  /** Containers whose port fix was applied from here; their progress shows under the item. */
  fixing: ReadonlySet<string>;
  onBind: (row: ChecklistContainer) => void;
  onIgnore: (row: ChecklistContainer) => void;
  onUnignore: (ignore: ChecklistIgnoreInfo) => void;
}): React.JSX.Element {
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const toggle = (subject: string) =>
    setShown((current) => {
      const next = new Set(current);
      if (!next.delete(subject)) next.add(subject);
      return next;
    });

  return (
    <ul aria-label={`Containers in ${item.title}`} className="mt-2 space-y-1.5">
      {(item.containers ?? []).map((row) => {
        const ignore = row.ignore ?? null;
        const Icon = STATUS_ICON[row.status];
        const open = row.status === 'fail' || row.status === 'warn';
        return (
          <li
            key={row.subject}
            aria-label={`${row.name}: ${ignore ? 'Ignored' : STATUS_WORD[row.status]}`}
            className={cn(
              'space-y-1.5 rounded-xl bg-foreground/[0.025] px-3 py-2.5 ring-1 ring-inset ring-foreground/[0.06]',
              ignore && IGNORED_FADE,
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-md',
                  STATUS_TILE[row.status],
                )}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
              </span>
              <span className="break-all font-mono text-xs font-medium text-foreground">
                {row.name}
              </span>
              <Chip tone={row.stack ? 'primary' : 'neutral'}>
                {row.stack ? `App ${row.stack}` : 'Not from Runova'}
              </Chip>
              {ignore && <Chip>Ignored</Chip>}
              <span className="ml-auto flex flex-wrap items-center gap-1">
                {row.canBindToLoopback && open && !ignore && !fixing.has(row.name) && (
                  <Button size="sm" onClick={() => onBind(row)}>
                    <Lock className="h-3.5 w-3.5" /> Bind to 127.0.0.1
                  </Button>
                )}
                {row.howToFix && !ignore && (
                  <Button
                    size="sm"
                    variant="soft"
                    aria-expanded={shown.has(row.subject)}
                    onClick={() => toggle(row.subject)}
                  >
                    <Code className="h-3.5 w-3.5" /> How to fix
                  </Button>
                )}
                <IgnoreButton
                  name={row.name}
                  ignore={ignore}
                  admin={admin}
                  hidden={!open && !ignore}
                  onIgnore={() => onIgnore(row)}
                  onUnignore={onUnignore}
                />
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{row.risk}</p>
            {ignore && <IgnoredNote ignore={ignore} />}
            {row.howToFix && shown.has(row.subject) && !ignore && (
              <HowToFix name={row.name} lines={row.howToFix} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Ignore with a reason, or show again; Admins only, as the core checks too. */
export function IgnoreButton({
  name,
  ignore,
  admin,
  hidden = false,
  onIgnore,
  onUnignore,
}: {
  name: string;
  ignore: ChecklistIgnoreInfo | null;
  admin: boolean;
  hidden?: boolean;
  onIgnore: () => void;
  onUnignore: (ignore: ChecklistIgnoreInfo) => void;
}): React.JSX.Element | null {
  if (hidden) return null;
  const label = ignore ? `Stop ignoring ${name}` : `Ignore ${name}`;
  return (
    <SimpleTooltip
      label={
        admin
          ? ignore
            ? 'Stop ignoring: it counts in the score again.'
            : 'Ignore with a reason.'
          : 'Only an Admin or Owner can ignore checklist items.'
      }
      wrapTrigger={!admin}
    >
      <Button
        size="sm"
        variant="ghost"
        aria-label={label}
        disabled={!admin}
        onClick={() => (ignore ? onUnignore(ignore) : onIgnore())}
      >
        {ignore ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      </Button>
    </SimpleTooltip>
  );
}

/** Why it is ignored, by whom. */
export function IgnoredNote({ ignore }: { ignore: ChecklistIgnoreInfo }): React.JSX.Element {
  return (
    <p className="text-[11px] text-muted-foreground">
      Ignored: <span className="text-foreground">{ignore.reason}</span>
      {` (${ignore.createdBy}, ${new Date(ignore.createdAtUnixMs).toLocaleDateString()})`}
    </p>
  );
}

/** The compose lines to change, removed lines red and added ones green, with a copy button. */
function HowToFix({ name, lines }: { name: string; lines: string }): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <pre aria-label={`How to fix ${name}`} className={CODE_WELL}>
        {lines.split('\n').map((line, index) => (
          <span
            key={index}
            className={cn(
              'block',
              line.startsWith('+')
                ? 'text-success'
                : line.startsWith('-')
                  ? 'text-destructive'
                  : line.startsWith('#')
                    ? 'text-muted-foreground'
                    : undefined,
            )}
          >
            {line}
          </span>
        ))}
      </pre>
      <Button
        size="sm"
        variant="soft"
        onClick={() =>
          void navigator.clipboard
            .writeText(lines)
            .then(() => toast.success('Lines copied.'))
            .catch(() => toast.error('Could not copy the lines.'))
        }
      >
        <Copy className="h-3.5 w-3.5" /> Copy the lines
      </Button>
    </div>
  );
}
