import { useState } from 'react';
import { useForge } from '@/components/forge/ForgeProvider';
import { NotificationRow, useNotificationActions } from '@/components/github/notifications';
import { Bell, CircleCheck } from '@/components/icons';
import { EmptyState, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { HubNotice, ListSkeleton, ListToolbar } from './parts';
import { sameRepo, useNotifications } from './useGithubHub';

type Scope = 'repo' | 'all';

/**
 * Notifications: this repository's by default, every repository's on request. They come from the
 * same cache as the dashboard card, so marking one read here clears it there too.
 */
export function NotificationsTab({
  projectId,
  repo,
}: {
  projectId: string;
  repo: string | null;
}): React.JSX.Element {
  const { words, forge } = useForge();
  const [scope, setScope] = useState<Scope>(repo ? 'repo' : 'all');
  const query = useNotifications(projectId, forge);
  const { markOne, markAll } = useNotificationActions(
    forge?.kind === 'gitlab' ? { projectId, baseUrl: forge.baseUrl } : undefined,
  );
  const result = query.data;
  const all = result?.ok ? result.notifications : [];
  const shown = scope === 'repo' && repo ? all.filter((item) => sameRepo(item.repo, repo)) : all;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <PillTabs
          id="github-notification-scope"
          label="Whose notifications"
          kind="toggle"
          items={[
            ...(repo ? [{ value: 'repo' as const, label: `This ${words.repository}` }] : []),
            {
              value: 'all' as const,
              label: forge?.kind === 'gitlab' ? 'All projects' : 'All repositories',
            },
          ]}
          value={scope}
          onChange={setScope}
        />
        {scope === 'all' && all.length > 0 ? (
          <Button
            size="sm"
            variant="soft"
            shape="pill"
            className="ml-auto"
            disabled={markAll.isPending}
            onClick={() => markAll.mutate()}
          >
            <CircleCheck />
            {forge?.kind === 'gitlab' ? 'Mark all as done' : 'Mark all as read'}
          </Button>
        ) : null}
      </ListToolbar>
      {query.isPending ? (
        <ListSkeleton rows={5} />
      ) : !result?.ok ? (
        <HubNotice
          result={{
            onGithub: true,
            cliAvailable: result?.cliAvailable !== false,
            authenticated: result?.authenticated !== false,
            error: result?.error,
          }}
          what={forge?.kind === 'gitlab' ? 'your To-Do list' : 'notifications'}
          onRetry={() => void query.refetch()}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="All caught up"
          description={
            scope === 'repo'
              ? `Nothing new about this ${words.repository}.`
              : forge?.kind === 'gitlab'
                ? 'Nothing left on your To-Do list.'
                : 'No unread notifications on GitHub.'
          }
          className="flex-1"
        />
      ) : (
        <ul aria-label={words.notifications} className="min-h-0 flex-1 overflow-y-auto p-2">
          {shown.map((item) => (
            <li key={item.id}>
              <NotificationRow
                item={item}
                showRepo={scope === 'all'}
                marking={markOne.isPending && markOne.variables === item.id}
                onMarkRead={() => markOne.mutate(item.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
