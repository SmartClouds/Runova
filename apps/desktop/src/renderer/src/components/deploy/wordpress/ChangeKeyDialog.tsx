import { parseWpConnectionKey, type WpScope } from '@runova/core';
import type { DeployWordPressSite } from '@shared/deployWordPressTypes';
import { useCallback, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowRight,
  CircleCheck,
  CircleInfo,
  Clock,
  ExternalLink,
  Key,
  Spinner,
  TriangleAlert,
} from '@/components/icons';
import { Chip, Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useChangeKey } from './hooks';
import { KEY_HINTS, keyTimeLeft, SCOPE_LABEL, withoutSecrets, wpProblem } from './messages';

/**
 * Swaps a connected site's key for a new one from the same site's wp-admin, for a read-only key
 * that should deploy, a key revoked on the site, or a connector set up again. The site keeps its
 * name, projects and HTTP sign-in.
 *
 * The key lives only in this component's state, like in ConnectSiteDialog: it is read here to
 * show what changes and to refuse a key for another site before anything is sent, goes into one
 * `changeKey` call, and is cleared on success and whenever the dialog closes.
 */
export interface ChangeKeyDialogProps {
  site: DeployWordPressSite;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A multisite network keeps the connector page in the network admin. */
  multisite?: boolean;
}

const CONNECTOR_PAGE = 'runova-connector';

/** The connector's page in the site's admin, where keys are made. */
export function connectorAdminUrl(siteUrl: string, multisite = false): string {
  const base = siteUrl.replace(/\/+$/, '');
  return multisite
    ? `${base}/wp-admin/network/settings.php?page=${CONNECTOR_PAGE}`
    : `${base}/wp-admin/tools.php?page=${CONNECTOR_PAGE}`;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin.toLowerCase();
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const SCOPE_TONE: Record<WpScope, 'neutral' | 'primary'> = { read: 'neutral', write: 'primary' };

function AccessChange({
  from,
  to,
  timeLeft,
}: {
  from: WpScope;
  to: WpScope;
  timeLeft: string;
}): React.JSX.Element {
  const gains = from === 'read' && to === 'write';
  const loses = from === 'write' && to === 'read';
  return (
    <div className="rounded-xl bg-foreground/[0.03] p-3 ring-1 ring-inset ring-foreground/[0.08]">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div role="group" aria-label="Access before and after" className="flex items-end gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Now
            </p>
            <Chip tone={SCOPE_TONE[from]}>{SCOPE_LABEL[from]}</Chip>
          </div>
          <ArrowRight aria-hidden className="mb-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              New key
            </p>
            <Chip tone={SCOPE_TONE[to]}>{SCOPE_LABEL[to]}</Chip>
          </div>
        </div>
        <p className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock aria-hidden className="h-3 w-3 shrink-0" />
          {timeLeft}
        </p>
      </div>
      <p
        className={cn(
          'mt-3 flex items-start gap-1.5 border-t border-foreground/[0.06] pt-2.5 text-xs leading-relaxed',
          gains ? 'text-success' : loses ? 'text-warning' : 'text-muted-foreground',
        )}
      >
        {gains && <CircleCheck aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
        {loses && <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
        <span>
          {gains
            ? 'This computer will be able to deploy to the site.'
            : loses
              ? "This computer can still pull, but won't be able to deploy anymore."
              : 'Same access as now.'}
        </span>
      </p>
    </div>
  );
}

function Step({
  number,
  done,
  children,
}: {
  number: number;
  done?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <li className="relative flex gap-3">
      <span
        aria-hidden
        className={cn(
          'grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ring-1 ring-inset transition-colors',
          done
            ? 'bg-primary text-primary-foreground ring-primary'
            : 'bg-primary/10 text-primary ring-primary/30',
        )}
      >
        {done ? <CircleCheck className="h-3.5 w-3.5" /> : number}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">{children}</div>
    </li>
  );
}

export function ChangeKeyDialog({
  site,
  open,
  onOpenChange,
  multisite = false,
}: ChangeKeyDialogProps): React.JSX.Element {
  const id = useId();
  const changeKey = useChangeKey(site.id);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const host = hostOf(site.siteUrl);

  const reset = useCallback(() => {
    setKey('');
    setProblem(null);
  }, []);

  useEffect(() => {
    if (!open) {
      reset();
      return undefined;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [open, reset]);

  const compact = key.replace(/\s+/g, '');
  const parsed = compact ? parseWpConnectionKey(compact, Math.floor(now / 1000)) : null;
  const parsedKey = parsed?.ok ? parsed.key : null;
  const otherSite =
    parsedKey !== null && originOf(parsedKey.siteUrl) !== originOf(site.siteUrl)
      ? hostOf(parsedKey.siteUrl)
      : null;
  const ready = parsedKey !== null && otherSite === null;
  const canChange = ready && !busy;

  function close(next: boolean): void {
    if (!next && busy) return;
    if (!next) reset();
    onOpenChange(next);
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!canChange || !parsedKey) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await changeKey(compact);
      reset();
      toast.success(`Changed the key for ${result.site.label}.`, {
        description: `${SCOPE_LABEL[result.site.scope]}. ${
          result.oldKeyRevoked ? 'The old key no longer works on the site.' : ''
        }`.trim(),
      });
      if (!result.oldKeyRevoked) {
        toast.warning(
          "Runova couldn't revoke the old key, so the old key may still work on the site. Revoke it in Tools > Runova Connector.",
        );
      }
      onOpenChange(false);
    } catch (error) {
      setProblem(withoutSecrets(wpProblem(error, 'changeKey'), [compact, parsedKey.pairingSecret]));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary"
            >
              <Key className="h-4 w-4" />
            </span>
            <span className="min-w-0 truncate">Change the key for {site.label}</span>
          </DialogTitle>
          <DialogDescription>
            Make a new key on {host} and paste it here. Runova connects with it, then revokes the
            old key on the site.
          </DialogDescription>
        </DialogHeader>

        <form
          id={`${id}-form`}
          className="-mx-1 space-y-4 overflow-y-auto px-1"
          onSubmit={(event) => void submit(event)}
        >
          <ol aria-label="How to change the key" className="space-y-4">
            <Step number={1} done={ready}>
              <p className="text-sm font-medium text-foreground">Make a key on the site</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                In wp-admin, open Tools &gt; Runova Connector and make a connection key. Pick
                read-only if this computer only needs to pull.
              </p>
              <Button
                type="button"
                size="sm"
                variant="soft"
                className="mt-2"
                onClick={() =>
                  void window.runova.shell.openExternal(connectorAdminUrl(site.siteUrl, multisite))
                }
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Runova Connector
              </Button>
            </Step>
            <Step number={2}>
              <Label htmlFor={`${id}-key`} className="text-sm font-medium">
                New connection key
              </Label>
              <Textarea
                id={`${id}-key`}
                value={key}
                readOnly={busy}
                onChange={(event) => {
                  setKey(event.target.value);
                  setProblem(null);
                }}
                placeholder="rnwp1..."
                rows={3}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                className="mt-1.5 break-all font-mono text-xs"
              />
              {parsed && !parsed.ok && (
                <p
                  role="alert"
                  className="mt-1.5 flex items-start gap-1.5 text-xs text-destructive"
                >
                  <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  {KEY_HINTS[parsed.error]}
                </p>
              )}
            </Step>
          </ol>

          {otherSite !== null && (
            <Notice tone="destructive" role="alert">
              This key was made on {otherSite}, not on {host}. Make the new key in Tools &gt; Runova
              Connector on {host}. The key you pasted still works for its own site.
            </Notice>
          )}

          {parsedKey && otherSite === null && (
            <AccessChange
              from={site.scope}
              to={parsedKey.scope}
              timeLeft={keyTimeLeft(parsedKey.expiresAt, now, 'change it')}
            />
          )}

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <CircleInfo className="mt-0.5 h-3 w-3 shrink-0" />
            The name, linked projects and HTTP sign-in stay as they are.
          </p>

          {problem && (
            <Notice tone="destructive" role="alert">
              {problem}
            </Notice>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={!canChange}>
            {busy ? (
              <Spinner className="h-3.5 w-3.5 motion-safe:animate-spin" />
            ) : (
              <Key className="h-3.5 w-3.5" />
            )}
            {busy ? 'Changing key' : 'Change key'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
