import { groupOtpCode } from '@runova/core';
import type { VaultOtpCode } from '@shared/apiTypes';
import { vaultErrorMessage } from '@shared/vaultErrors';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, RotateCw, TriangleAlert } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { showCopiedToast } from '@/lib/vault/clipboardToast';

/** How often the ring and the seconds move on. */
const TICK_MS = 250;
/** In the last seconds the next code shows, and the ring goes from amber to red. */
const SOON_S = 10;
const CRITICAL_S = 5;
const RING = 2 * Math.PI * 9;

type Urgency = 'calm' | 'soon' | 'critical';

function urgencyOf(secondsLeft: number): Urgency {
  if (secondsLeft <= CRITICAL_S) return 'critical';
  if (secondsLeft <= SOON_S) return 'soon';
  return 'calm';
}

const URGENCY_COLOR: Record<Urgency, string> = {
  calm: 'text-primary',
  soon: 'text-warning',
  critical: 'text-destructive',
};

/** Empties as the code's time runs out. */
function CountdownRing({
  secondsLeft,
  fraction,
}: {
  secondsLeft: number;
  fraction: number;
}): React.JSX.Element {
  const urgency = urgencyOf(secondsLeft);
  return (
    <div
      role="timer"
      aria-label={`${secondsLeft} second${secondsLeft === 1 ? '' : 's'} left`}
      data-urgency={urgency}
      className={cn('flex items-center gap-1.5', URGENCY_COLOR[urgency])}
    >
      <svg viewBox="0 0 22 22" className="h-5 w-5 -rotate-90" aria-hidden>
        <circle
          cx="11"
          cy="11"
          r="9"
          fill="none"
          className="stroke-current opacity-15"
          strokeWidth="2.5"
        />
        <circle
          cx="11"
          cy="11"
          r="9"
          fill="none"
          className="stroke-current motion-safe:transition-[stroke-dashoffset] motion-safe:duration-300 motion-safe:ease-linear"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={RING}
          strokeDashoffset={RING * (1 - Math.max(0, Math.min(1, fraction)))}
        />
      </svg>
      <span className="w-5 text-xs font-medium tabular-nums" aria-hidden>
        {secondsLeft}
      </span>
    </div>
  );
}

/**
 * An entry's one-time code (E181), worked out in main: this row only ever holds the code, never
 * the key. It asks again when the code runs out or the entry changes. `version` is the entry's
 * `updatedAt`, so an edited key gives a fresh code at once.
 */
export function OtpCodeRow({
  entryId,
  version,
}: {
  entryId: string;
  version: number;
}): React.JSX.Element {
  const [shown, setShown] = useState<VaultOtpCode | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setShown(await window.runova.vault.otpCode(entryId));
    } catch (error) {
      setShown({ ok: false, message: vaultErrorMessage(error) });
    }
    setNow(Date.now());
  }, [entryId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version of the entry asks again.
  useEffect(() => {
    void load();
  }, [load, version]);

  const validUntil = shown?.ok ? shown.validUntil : null;

  useEffect(() => {
    if (validUntil === null) return;
    const tick = setInterval(() => setNow(Date.now()), TICK_MS);
    const refresh = setTimeout(() => void load(), Math.max(0, validUntil - Date.now()) + 50);
    return () => {
      clearInterval(tick);
      clearTimeout(refresh);
    };
  }, [validUntil, load]);

  useEffect(() => {
    if (!copied) return;
    const done = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(done);
  }, [copied]);

  async function copy(): Promise<void> {
    try {
      const { clearsAt } = await window.runova.vault.copyOtpCode(entryId);
      setCopied(true);
      showCopiedToast('Code', clearsAt);
    } catch (error) {
      toast.error('Could not copy the code', { description: vaultErrorMessage(error) });
    }
  }

  async function next(): Promise<void> {
    try {
      setShown(await window.runova.vault.otpNext(entryId));
    } catch (error) {
      toast.error('Could not get the next code', { description: vaultErrorMessage(error) });
    }
  }

  let body: React.ReactNode = <span className="text-muted-foreground">…</span>;
  let actions: React.ReactNode = null;
  if (shown && !shown.ok) {
    body = (
      <span className="inline-flex items-center gap-1.5 text-warning">
        <TriangleAlert className="h-3 w-3 shrink-0" />
        {shown.message}
      </span>
    );
  } else if (shown?.ok) {
    const secondsLeft =
      shown.validUntil === null ? 0 : Math.max(0, Math.ceil((shown.validUntil - now) / 1000));
    const fraction =
      shown.validUntil === null ? 1 : (shown.validUntil - now) / (shown.period * 1000);
    const showNext = shown.validUntil !== null && secondsLeft <= CRITICAL_S && shown.next;
    body = (
      <div className="flex items-center gap-3">
        <div className="min-w-0">
          <span
            key={shown.code}
            aria-label={`Code ${shown.code.split('').join(' ')}`}
            className="block select-text font-mono text-2xl font-semibold leading-8 tracking-[0.08em] tabular-nums motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
          >
            {groupOtpCode(shown.code)}
          </span>
          {showNext && shown.next && (
            <span className="block text-[11px] text-muted-foreground tabular-nums motion-safe:animate-in motion-safe:fade-in">
              Next {groupOtpCode(shown.next)}
            </span>
          )}
        </div>
        {shown.validUntil !== null && (
          <CountdownRing secondsLeft={secondsLeft} fraction={fraction} />
        )}
      </div>
    );
    actions = (
      <>
        {shown.kind === 'hotp' && (
          <SimpleTooltip label="Next code">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Next code"
              onClick={() => void next()}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </Button>
          </SimpleTooltip>
        )}
        <SimpleTooltip label="Copy code">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Copy code"
            onClick={() => void copy()}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-primary motion-safe:animate-in motion-safe:zoom-in-50" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </Button>
        </SimpleTooltip>
      </>
    );
  }

  return (
    <div className="group flex flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-3">
      <p className="w-28 shrink-0 text-xs text-muted-foreground">One-time code</p>
      <div className="min-w-[min(100%,10rem)] flex-1 text-sm">{body}</div>
      {actions && <div className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</div>}
    </div>
  );
}
