import type { ProxyStatus, RdpProxyPolicy } from '@shared/apiTypes';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, NetworkIcon, Plug, ShieldSolid, TriangleAlert } from '@/components/icons';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';

const CHOICES: ReadonlyArray<{
  value: RdpProxyPolicy;
  label: string;
  hint: string;
  icon: typeof Plug;
}> = [
  {
    value: 'app',
    label: 'Follow Network settings',
    hint: 'Uses the proxy from Settings when one is on, and skips it for addresses on its bypass list.',
    icon: NetworkIcon,
  },
  {
    value: 'direct',
    label: 'Connect directly',
    hint: 'Never uses a proxy for this server. Good for computers on your own network or VPN.',
    icon: Plug,
  },
  {
    value: 'always',
    label: 'Always use the proxy',
    hint: 'Only connects through the proxy, bypass list or not. Never falls back to a direct connection.',
    icon: ShieldSolid,
  },
];

/** A few words for each choice, for the section heading and the server list. */
export const RDP_PROXY_SHORT_LABEL: Record<RdpProxyPolicy, string> = {
  app: 'Network settings',
  direct: 'No proxy',
  always: 'Proxy only',
};

const SETTINGS_LINK = '/settings?tab=network';

/** What the Network settings are doing right now, in a few words. */
function networkSummary(status: ProxyStatus): React.ReactNode {
  if (status.effectiveServer) {
    return (
      <code className="truncate font-mono text-[11px] text-foreground">
        {status.effectiveServer}
      </code>
    );
  }
  return (
    <span className="text-foreground">
      {status.mode === 'system' ? 'System proxy, none set on this computer' : 'No proxy'}
    </span>
  );
}

/** One sentence on what the chosen option means with the Network settings as they are. */
function outcome(choice: RdpProxyPolicy, server: string | null): string {
  if (choice === 'direct') {
    return server
      ? `Connects straight to the computer and skips ${server}.`
      : 'Connects straight to the computer, and keeps doing so if you turn a proxy on later.';
  }
  if (choice === 'always') {
    return 'Goes through the proxy even for addresses on its bypass list.';
  }
  return server
    ? 'Goes through the proxy, unless this computer is on its bypass list.'
    : 'Connects directly for now, and through the proxy once you turn one on.';
}

/**
 * Whether one Remote Desktop server goes through the proxy from the Network settings. Shown with
 * what those settings are doing right now, so each choice says what it will actually do, and a
 * server that insists on a proxy warns before it is saved if there is none to use.
 */
export function RdpProxyChoice({
  value,
  onChange,
  onOpenSettings,
}: {
  value: RdpProxyPolicy;
  onChange: (value: RdpProxyPolicy) => void;
  /** Called as the Network settings link is followed, so the dialog can close first. */
  onOpenSettings?: () => void;
}): React.JSX.Element {
  const ids = useId();
  const statusQuery = useQuery({
    queryKey: queryKeys.proxyStatus,
    queryFn: () => window.runova.proxy.status(),
  });
  const status = statusQuery.data;
  const server = status?.effectiveServer ?? null;
  const noProxyToUse = status !== undefined && !server;

  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Proxy" className="flex flex-col gap-2">
        {CHOICES.map((choice) => {
          const active = value === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-labelledby={`${ids}-${choice.value}-label`}
              aria-describedby={`${ids}-${choice.value}-hint`}
              onClick={() => onChange(choice.value)}
              className={cn(
                'group flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-all duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-primary/50 bg-primary/10 ring-1 ring-primary/40'
                  : 'border-border bg-background/40 hover:border-foreground/20 hover:bg-accent/40',
              )}
            >
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors',
                  active
                    ? 'bg-primary/15 text-primary'
                    : 'bg-foreground/[0.06] text-muted-foreground group-hover:text-foreground',
                )}
              >
                <choice.icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  id={`${ids}-${choice.value}-label`}
                  className="block text-sm font-medium leading-5"
                >
                  {choice.label}
                </span>
                <span
                  id={`${ids}-${choice.value}-hint`}
                  className="mt-0.5 block text-xs leading-relaxed text-muted-foreground"
                >
                  {choice.hint}
                </span>
              </span>
              <span
                aria-hidden
                className={cn(
                  'mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                  active ? 'border-primary' : 'border-muted-foreground/40',
                )}
              >
                <span
                  className={cn(
                    'h-2 w-2 rounded-full bg-primary transition-transform duration-150',
                    active ? 'scale-100' : 'scale-0',
                  )}
                />
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-background/40 px-3 py-2 text-xs text-muted-foreground">
        <NetworkIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="shrink-0">Network settings:</span>
        <span className="flex min-w-0 flex-1 items-center">
          {status ? networkSummary(status) : <span>Checking…</span>}
        </span>
        <Link
          to={SETTINGS_LINK}
          onClick={onOpenSettings}
          aria-label="Change the proxy in Network settings"
          className="shrink-0 font-medium text-primary transition-colors hover:text-primary/80"
        >
          Change
        </Link>
      </div>

      {value === 'always' && noProxyToUse ? (
        <div
          role="alert"
          className="flex gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-900 dark:text-amber-200"
        >
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="space-y-1">
            <p>
              No proxy is on in the Network settings, so this server won't connect until you turn a
              proxy on.
            </p>
            <Link
              to={SETTINGS_LINK}
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 font-semibold transition-opacity hover:opacity-80"
            >
              Open Network settings
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      ) : status ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{outcome(value, server)}</p>
      ) : null}
    </div>
  );
}
