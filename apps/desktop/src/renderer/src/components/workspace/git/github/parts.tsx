import type { GithubHubResult, GithubLabel } from '@shared/apiTypes';
import { useForge } from '@/components/forge/ForgeProvider';
import { GitlabSetupNotice, gitlabSetup } from '@/components/forge/GitlabSetupNotice';
import { GhSetupHint, useGhSetupActions } from '@/components/github/notifications';
import { Github } from '@/components/icons';
import { EmptyState, LoadFailure } from '@/components/pageKit';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { initials, loginHue, parseHexColor, rgb } from './format';

/** The pieces every section of the GitHub view shares. */

/**
 * Why a section has nothing to show: gh missing, gh signed out, a GitLab server that is not
 * connected, a project that is on neither host, or the host itself failing. Each asks the user for something different.
 */
export function HubNotice({
  result,
  what,
  onRetry,
}: {
  result: Pick<
    GithubHubResult<unknown>,
    'onGithub' | 'cliAvailable' | 'authenticated' | 'error' | 'access' | 'forge' | 'unknownServer'
  >;
  /** What the section would show, finishing "to see ...". */
  what: string;
  onRetry: () => void;
}): React.JSX.Element {
  const setup = useGhSetupActions();
  const { words, kind, forge } = useForge();
  // The hook's project stands in where a result was never made, such as a failed call.
  const status = { forge, ...result };
  if (gitlabSetup(status)) return <GitlabSetupNotice status={status} className="flex-1" />;
  if (!result.onGithub) {
    return (
      <EmptyState
        icon={Github}
        title="Not on GitHub or GitLab"
        description="This project's origin remote does not point at a repository on either."
        className="flex-1"
      />
    );
  }
  if (kind === 'github' && (!result.cliAvailable || !result.authenticated)) {
    return (
      <EmptyState
        icon={Github}
        title={result.cliAvailable ? 'Sign in to GitHub' : 'GitHub CLI needed'}
        description={
          <GhSetupHint
            cliAvailable={result.cliAvailable}
            onInstall={setup.install}
            onSignIn={setup.signIn}
            what={what}
          />
        }
        className="flex-1"
      />
    );
  }
  return (
    <div className="p-4">
      <LoadFailure message={result.error ?? `${words.name} did not answer.`} retry={onRetry} />
    </div>
  );
}

/** A GitHub label: its own colour as a dot and a faint wash, the name in the theme's text. */
export function LabelChip({ label }: { label: GithubLabel }): React.JSX.Element {
  const color = parseHexColor(label.color);
  return (
    <span
      className="inline-flex h-5 max-w-40 shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-2 text-[11px] font-medium leading-none text-foreground/85"
      style={color ? { backgroundColor: rgb(color, 0.14) } : undefined}
    >
      <span
        aria-hidden
        className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/60"
        style={color ? { backgroundColor: rgb(color) } : undefined}
      />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

/**
 * A person as two letters on a steady colour. The app's content policy keeps pictures from
 * GitHub out, so this stands in for an avatar.
 */
export function PersonAvatar({
  login,
  label,
  size = 'sm',
  className,
}: {
  login: string;
  /** The accessible name, when more than the login is worth saying. */
  label?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}): React.JSX.Element {
  const hue = loginHue(login);
  return (
    <SimpleTooltip label={label ?? login}>
      <span
        role="img"
        aria-label={label ?? login}
        className={cn(
          'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ring-2 ring-background',
          size === 'xs' && 'h-5 w-5 text-[8px]',
          size === 'sm' && 'h-6 w-6 text-[9px]',
          size === 'md' && 'h-8 w-8 text-[11px]',
          className,
        )}
        style={{
          backgroundColor: `hsl(${hue} 55% 45% / 0.22)`,
          color: `hsl(${hue} 70% 72%)`,
        }}
      >
        {initials(login)}
      </span>
    </SimpleTooltip>
  );
}

/** Placeholder rows in the shape of a list of PRs or issues. */
export function ListSkeleton({ rows = 6 }: { rows?: number }): React.JSX.Element {
  return (
    <div className="space-y-1 p-3" aria-busy>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-start gap-3 rounded-xl px-3 py-3">
          <Skeleton className="h-5 w-5 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 rounded" style={{ width: `${78 - i * 6}%` }} />
            <Skeleton className="h-3 w-1/3 rounded" />
          </div>
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** The bar of filters along the top of a list section. */
export function ListToolbar({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-2 px-4 py-3 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A small card heading inside the overview. */
export function CardHeading({
  icon,
  children,
  action,
  id,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
  id?: string;
}): React.JSX.Element {
  return (
    <div className="mb-3 flex items-center gap-2">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-foreground/[0.06] text-muted-foreground [&_svg]:h-3 [&_svg]:w-3">
        {icon}
      </span>
      <h3 id={id} className="min-w-0 flex-1 truncate text-[13px] font-semibold">
        {children}
      </h3>
      {action}
    </div>
  );
}
