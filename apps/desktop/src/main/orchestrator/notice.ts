import type { AppNotification, OrchestrationState, RunNoticeKind } from '@runova/core';
import type { ForwardEvent } from '../notifications/forward';

/** What people hear about a team: in the app with its words, on a phone only that it happened. */

type Run = Pick<OrchestrationState, 'id' | 'projectId'>;

const ROUTE = '/orchestrator?run=';

export function appNotice(
  run: Run,
  notice: { kind: RunNoticeKind; title: string; body: string },
  projectName: string | null,
  now: Date,
): AppNotification {
  // Work that waits to be landed is good news in the window, which shows it right there.
  const good = notice.kind === 'ready' || notice.kind === 'finished';
  return {
    id: `orchestrator:${run.id}:${now.getTime().toString(36)}:${notice.kind}`,
    kind: good ? 'orchestrator-finished' : 'orchestrator-attention',
    title: notice.title,
    body: notice.body,
    projectId: run.projectId,
    projectName: projectName ?? '',
    htmlUrl: null,
    route: `${ROUTE}${encodeURIComponent(run.id)}`,
    createdAt: now.toISOString(),
    read: false,
  };
}

/** Never what was asked or said: a push passes servers that are not the user's. */
export function phoneNotice(
  run: Run,
  kind: RunNoticeKind,
  projectName: string | null,
): ForwardEvent {
  return {
    category: 'relay',
    // On a phone, work that waits to be landed is something to do.
    status: kind === 'finished' ? 'team-finished' : 'team-attention',
    project: projectName ?? 'Runova',
    itemId: `team:${run.id}`,
  };
}
