import type {
  SecureAccessRun,
  SecureAccessStep,
  SecureAccessStepId,
} from '@shared/secureAccessTypes';
import { GuidedFix } from '@/components/cloudflare/server/GuidedFix';
import { Check, Minus, RefreshCw, Spinner, Undo, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** What each step does, in the words of the person it is done for. */
function stepTitle(id: SecureAccessStepId, run: SecureAccessRun): string {
  switch (id) {
    case 'check':
      return run.kind === 'on' ? 'Check the server and the name' : 'Check the server';
    case 'nginx':
      return 'Get the web server ready';
    case 'tunnel':
      return 'Connect the server to Cloudflare and add the DNS record';
    case 'domain':
      return `Answer at ${run.domain}`;
    case 'proof':
      return `Get in through ${run.domain} from this computer`;
    case 'ports':
      return 'Close ports 80 and 443';
    case 'ssh':
      return run.choice?.ssh === 'cloudflare' ? 'Move SSH behind Cloudflare' : 'Close SSH';
    case 'reopen':
      return 'Open the ports and get in over SSH';
    case 'domainOff':
      return `Stop answering at ${run.domain}`;
    case 'cleanUp':
      return 'Point your websites back and tidy up at Cloudflare';
  }
}

const STATE_WORDS: Record<SecureAccessStep['state'], string> = {
  waiting: 'waiting',
  running: 'in progress',
  done: 'done',
  skipped: 'skipped',
  failed: 'failed',
};

function Marker({ state }: { state: SecureAccessStep['state'] }): React.JSX.Element {
  return (
    <span
      className={cn(
        'relative z-[1] flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-1 ring-inset transition-colors duration-200',
        state === 'done' && 'bg-primary text-primary-foreground ring-primary',
        state === 'running' && 'bg-primary/12 text-primary ring-primary/40',
        state === 'failed' && 'bg-destructive text-destructive-foreground ring-destructive',
        state === 'skipped' && 'bg-foreground/[0.06] text-muted-foreground ring-foreground/15',
        state === 'waiting' && 'ring-foreground/15',
      )}
    >
      {state === 'done' && <Check className="h-3 w-3" />}
      {state === 'running' && <Spinner className="h-3 w-3 motion-safe:animate-spin" />}
      {state === 'failed' && <X className="h-3 w-3" />}
      {state === 'skipped' && <Minus className="h-3 w-3" />}
      <span className="sr-only">{STATE_WORDS[state]}</span>
    </span>
  );
}

/** The run as it goes: one line a step, why it stopped, and the two ways on from there. */
export function SecureAccessProgress({
  run,
  owner,
  busy,
  problem,
  onRetry,
  onUndo,
}: {
  run: SecureAccessRun;
  owner: boolean;
  busy: boolean;
  problem: unknown;
  onRetry: () => void;
  onUndo: () => void;
}): React.JSX.Element {
  const failed = run.state === 'failed';
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {failed
          ? run.kind === 'on'
            ? 'It stopped on the way. Try again goes on from where it stopped, Undo takes back what was made.'
            : 'It stopped on the way. Try again goes on from where it stopped.'
          : 'This takes a few minutes. You can leave this page, it goes on by itself while Runova is open.'}
      </p>
      <ol aria-label="Steps" aria-busy={!failed}>
        {run.steps.map((step, index) => (
          <li
            key={step.id}
            aria-current={step.state === 'running' ? 'step' : undefined}
            className="relative flex gap-3 pb-3 last:pb-0"
          >
            {index < run.steps.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute bottom-0 left-[9.5px] top-5 w-px',
                  step.state === 'done' ? 'bg-primary/40' : 'bg-foreground/10',
                )}
              />
            )}
            <Marker state={step.state} />
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  'break-words text-sm leading-5',
                  step.state === 'waiting' || step.state === 'skipped'
                    ? 'text-muted-foreground'
                    : 'text-foreground',
                  (step.state === 'running' || step.state === 'failed') && 'font-medium',
                )}
              >
                {stepTitle(step.id, run)}
              </p>
              {step.note && <p className="mt-0.5 text-xs text-muted-foreground">{step.note}</p>}
              {step.state === 'failed' && run.error && (
                <div className="mt-1.5">
                  <GuidedFix error={new Error(run.error)} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {problem ? <GuidedFix error={problem} /> : null}
      {failed && owner && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" /> Try again
          </Button>
          {run.kind === 'on' && (
            <Button size="sm" variant="soft" disabled={busy} onClick={onUndo}>
              <Undo className="h-3.5 w-3.5" /> Undo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
