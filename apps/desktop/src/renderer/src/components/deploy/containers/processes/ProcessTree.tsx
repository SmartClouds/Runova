import { commandLine, shortCommandLine } from '@shared/deploy/processWatchValidation';
import type { ProcessNodeInfo } from '@shared/deployProcessWatchTypes';
import { Ban, Spinner } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { cn } from '@/lib/utils';
import { ago, dateTime } from '../../security/format';
import { PROCESS_TEXT } from './text';

/** How far each level of the tree steps in, in pixels. */
const STEP = 16;

interface Placed {
  node: ProcessNodeInfo;
  depth: number;
}

/**
 * The nodes in tree order: each process under its parent, siblings by pid. A process whose parent
 * is not in the list (the shim, or PID 1 on the host) starts a tree of its own.
 */
export function placeNodes(nodes: readonly ProcessNodeInfo[]): Placed[] {
  const pids = new Set(nodes.map((node) => node.pid));
  const children = new Map<number, ProcessNodeInfo[]>();
  const roots: ProcessNodeInfo[] = [];
  for (const node of nodes) {
    if (node.parentPid !== node.pid && pids.has(node.parentPid)) {
      const list = children.get(node.parentPid) ?? [];
      list.push(node);
      children.set(node.parentPid, list);
    } else roots.push(node);
  }
  const placed: Placed[] = [];
  const seen = new Set<number>();
  const visit = (node: ProcessNodeInfo, depth: number) => {
    if (seen.has(node.pid)) return;
    seen.add(node.pid);
    placed.push({ node, depth });
    const under = [...(children.get(node.pid) ?? [])].sort((a, b) => a.pid - b.pid);
    for (const child of under) visit(child, depth + 1);
  };
  for (const root of [...roots].sort((a, b) => a.pid - b.pid)) visit(root, 0);
  // Parents that point at each other have no root; they still show, at the top.
  for (const node of [...nodes].sort((a, b) => a.pid - b.pid)) visit(node, 0);
  return placed;
}

/**
 * A process tree (T038): every process indented under its parent, a flagged one tinted with its
 * reasons as chips, its user, CPU, start time and command line (cut short, with a button that copies
 * it whole). Every bit of it is text from the server, drawn as text, never as markup.
 */
export function ProcessTree({
  nodes,
  focusPid,
  onKill,
  busyPid,
  label = PROCESS_TEXT.treeLabel,
}: {
  nodes: readonly ProcessNodeInfo[];
  /** The process the evidence is about, outlined. */
  focusPid?: number;
  /** Offers Kill on every process but the container's main one; absent when it cannot be killed. */
  onKill?: (node: ProcessNodeInfo) => void;
  busyPid?: number | null;
  label?: string;
}): React.JSX.Element {
  return (
    <ul aria-label={label} className="space-y-px">
      {placeNodes(nodes).map(({ node, depth }) => (
        <ProcessRow
          key={`${node.pid}:${node.startTicks}`}
          node={node}
          depth={depth}
          focus={node.pid === focusPid}
          busy={busyPid === node.pid}
          disabled={busyPid !== undefined && busyPid !== null}
          {...(onKill && !node.main && node.pid > 1 ? { onKill: () => onKill(node) } : {})}
        />
      ))}
    </ul>
  );
}

function ProcessRow({
  node,
  depth,
  focus,
  busy,
  disabled,
  onKill,
}: {
  node: ProcessNodeInfo;
  depth: number;
  focus: boolean;
  busy: boolean;
  disabled: boolean;
  onKill?: () => void;
}): React.JSX.Element {
  const flagged = node.reasons.length > 0;
  const full = node.argv.length > 0 ? commandLine(node.argv) : '';
  return (
    <li
      data-pid={node.pid}
      data-flagged={flagged || undefined}
      className={cn(
        'group relative flex gap-3 rounded-lg py-2 pr-2',
        flagged ? 'bg-destructive/[0.07]' : 'hover:bg-foreground/[0.03]',
        focus && 'ring-1 ring-inset ring-destructive/40',
      )}
      style={{ paddingLeft: 8 + depth * STEP }}
    >
      {depth > 0 && (
        <span
          aria-hidden
          className="absolute top-0 bottom-0 border-l border-foreground/10"
          style={{ left: 8 + (depth - 1) * STEP + 5 }}
        />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn('text-sm font-medium', flagged ? 'text-destructive' : 'text-foreground')}
          >
            {node.name}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">PID {node.pid}</span>
          {node.main && <Chip>{PROCESS_TEXT.main}</Chip>}
          {node.reasons.map((reason) => (
            <Chip key={`${reason.rule}:${reason.text}`} tone="destructive" data-rule={reason.rule}>
              {reason.text}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
          <span>{PROCESS_TEXT.user(node)}</span>
          {node.cpuPercent !== undefined && node.cpuPercent !== null && (
            <>
              <span aria-hidden>·</span>
              <span>{PROCESS_TEXT.cpu(node.cpuPercent)}</span>
            </>
          )}
          {node.startedAtUnixMs > 0 && (
            <>
              <span aria-hidden>·</span>
              <span title={dateTime(node.startedAtUnixMs)}>
                started {ago(node.startedAtUnixMs)}
              </span>
            </>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <code
            data-testid="process-command"
            className="min-w-0 truncate font-mono text-[11px] text-foreground/80"
          >
            {full ? shortCommandLine(node.argv) : PROCESS_TEXT.noCommand}
          </code>
          {full && <CopyButton text={full} label={PROCESS_TEXT.copyCommand} />}
        </div>
        {node.argvTruncated && (
          <p className="text-[11px] text-muted-foreground">{PROCESS_TEXT.cutShort}</p>
        )}
        {node.connections.length > 0 && (
          <ul aria-label={PROCESS_TEXT.connections} className="space-y-0.5">
            {node.connections.map((connection) => (
              <li
                key={`${connection.local}>${connection.remote}`}
                className="font-mono text-[11px] text-muted-foreground"
              >
                {connection.local} → {connection.remote}
                {connection.established ? '' : ' (not connected)'}
              </li>
            ))}
          </ul>
        )}
      </div>
      {onKill && (
        <div className="shrink-0">
          <Button
            size="sm"
            variant={flagged ? 'danger' : 'ghost'}
            aria-label={PROCESS_TEXT.killLabel(node)}
            disabled={disabled}
            className={cn(
              !flagged && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            )}
            onClick={onKill}
          >
            {busy ? <Spinner className="motion-safe:animate-spin" /> : <Ban />}
            {PROCESS_TEXT.kill}
          </Button>
        </div>
      )}
    </li>
  );
}
