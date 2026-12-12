import type { GithubNotificationItem, GithubNotifications } from '@shared/apiTypes';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  Bell,
  CircleCheck,
  CircleQuestion,
  ExternalLink,
  GitCommit,
  GitPullRequest,
  MessageSquare,
  Spinner,
  Tag,
} from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { timeAgo } from '@/lib/time';
import { useTerminalStore } from '@/stores/terminalStore';

/**
 * The GitHub notification pieces the dashboard card and the source control panel's GitHub view
 * share: a row, the hint shown when gh is missing or signed out, and the mark-as-read actions.
 */

const GH_INSTALL_URL = 'https://cli.github.com/';
const QUERY_META = { silentLoading: true } as const;

const REASON_LABELS: Record<string, string> = {
  assign: 'Assigned',
  author: 'Your thread',
  comment: 'Comment',
  invitation: 'Invitation',
  manual: 'Subscribed',
  mention: 'Mentioned',
  review_requested: 'Review requested',
  security_alert: 'Security alert',
  state_change: 'Updated',
  subscribed: 'Watching',
  team_mention: 'Team mention',
  ci_activity: 'CI',
  approval_requested: 'Approval requested',
  // GitLab's own reasons for something being on the To-Do list.
  assigned: 'Assigned',
  mentioned: 'Mentioned',
  directly_addressed: 'Mentioned',
  build_failed: 'Pipeline failed',
  approval_required: 'Approval requested',
  unmergeable: 'Can not be merged',
  marked: 'Added by you',
};

const TYPE_LABELS: Record<string, string> = {
  Issue: 'Issue',
  PullRequest: 'Pull request',
  Commit: 'Commit',
  Release: 'Release',
  Discussion: 'Discussion',
  CheckSuite: 'Check suite',
  RepositoryInvitation: 'Invitation',
  Alert: 'Alert',
};

export function NotificationTypeIcon({ type }: { type: string }): React.JSX.Element {
  const className = 'h-3.5 w-3.5';
  if (type === 'PullRequest') return <GitPullRequest className={className} />;
  if (type === 'Commit') return <GitCommit className={className} />;
  if (type === 'Release') return <Tag className={className} />;
  if (type === 'Discussion') return <MessageSquare className={className} />;
  if (type === 'Issue') return <CircleQuestion className={className} />;
  return <Bell className={className} />;
}

/** Opens the gh download page, or a terminal with `gh auth login` typed in and ready to run. */
export function useGhSetupActions(): { install: () => void; signIn: () => void } {
  const openSession = useTerminalStore((s) => s.openSession);
  return {
    install: () => void window.runova.shell.openExternal(GH_INSTALL_URL),
    signIn: () => {
      openSession({ title: 'GitHub login', initialInput: 'gh auth login' });
      toast.info('Press Enter in the terminal to sign in to GitHub.');
    },
  };
}

export function GhSetupHint({
  cliAvailable,
  onInstall,
  onSignIn,
  what = 'activity',
}: {
  cliAvailable: boolean;
  onInstall: () => void;
  onSignIn: () => void;
  /** What the user gets once gh works, finishing the sentence "to see ...". */
  what?: string;
}): React.JSX.Element {
  if (!cliAvailable) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        Install the{' '}
        <button type="button" className="underline underline-offset-2" onClick={onInstall}>
          GitHub CLI
        </button>{' '}
        to see {what}.
      </p>
    );
  }
  return (
    <p className="text-center text-sm text-muted-foreground">
      Run{' '}
      <button type="button" className="underline underline-offset-2" onClick={onSignIn}>
        gh auth login
      </button>{' '}
      to see your GitHub {what}.
    </p>
  );
}

export function NotificationRow({
  item,
  marking,
  onMarkRead,
  showRepo = true,
}: {
  item: GithubNotificationItem;
  marking: boolean;
  onMarkRead: () => void;
  /** Off where every row is from the same repository, so the name would only repeat. */
  showRepo?: boolean;
}): React.JSX.Element {
  const reason = REASON_LABELS[item.reason] ?? item.reason.replaceAll('_', ' ');
  const { kind, words } = useForge();
  const typeLabel =
    item.type === 'PullRequest' ? words.changeTitle : (TYPE_LABELS[item.type] ?? item.type);
  const done = kind === 'gitlab' ? 'Mark as done' : 'Mark as read';

  return (
    <div className="flex items-start gap-1 px-1 py-1">
      <button
        type="button"
        disabled={!item.url}
        onClick={() => {
          if (item.url) void window.runova.shell.openExternal(item.url);
        }}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.05] focus:outline-none focus-visible:bg-foreground/[0.06] disabled:cursor-default disabled:hover:bg-transparent"
      >
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06] text-muted-foreground">
          <NotificationTypeIcon type={item.type} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-3">
            <span className="line-clamp-2 text-sm font-medium leading-snug">{item.title}</span>
            <span className="shrink-0 pt-0.5 text-[11px] tabular-nums text-muted-foreground">
              {timeAgo(item.updatedAt)}
            </span>
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {showRepo ? (
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {item.repo}
              </span>
            ) : null}
            <Chip>{typeLabel}</Chip>
            <span className="text-[11px] text-muted-foreground">{reason}</span>
          </span>
        </span>
        {item.url && (
          <ExternalLink className="mt-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
        )}
      </button>
      <SimpleTooltip label={done}>
        <Button
          variant="ghost"
          size="icon"
          className="mt-1.5 shrink-0"
          disabled={marking}
          aria-label={done}
          onClick={onMarkRead}
        >
          {marking ? (
            <Spinner className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CircleCheck className="h-3.5 w-3.5" />
          )}
        </Button>
      </SimpleTooltip>
    </div>
  );
}

/**
 * Mark one thread, or all of them, as read, dropping them from the cached list right away. Given
 * a GitLab server, they are the entries of the To-Do list there, which are done rather than read.
 */
export function useNotificationActions(gitlab?: { projectId: string; baseUrl: string }) {
  const queryClient = useQueryClient();
  const queryKey = gitlab ? queryKeys.gitlabTodos(gitlab.baseUrl) : queryKeys.githubNotifications;

  const markOne = useMutation({
    mutationFn: (threadId: string) =>
      gitlab
        ? window.runova.github.markNotificationRead(gitlab.projectId, threadId)
        : window.runova.git.githubMarkNotificationRead(threadId),
    meta: QUERY_META,
    onSuccess: (result, threadId) => {
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      queryClient.setQueryData<GithubNotifications>(queryKey, (current) => {
        if (!current?.ok) return current;
        return {
          ...current,
          notifications: current.notifications.filter((item) => item.id !== threadId),
        };
      });
    },
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : 'Could not mark that notification as read.',
      );
    },
  });

  const markAll = useMutation({
    mutationFn: () =>
      gitlab
        ? window.runova.github.markNotificationsRead(gitlab.projectId)
        : window.runova.git.githubMarkNotificationsRead(),
    meta: QUERY_META,
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      queryClient.setQueryData<GithubNotifications>(queryKey, (current) => {
        if (!current?.ok) return current;
        return { ...current, notifications: [] };
      });
      toast.success(
        gitlab ? 'Your To-Do list is empty.' : 'All GitHub notifications marked as read.',
      );
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Could not mark notifications as read.');
    },
  });

  return { markOne, markAll };
}
