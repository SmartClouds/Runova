import { ACTIVITY_FILTERS, type ActivityFilter, filterKinds } from '@runova/core';
import type { StoredActivity } from '@shared/orchestratorTypes';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { History } from '@/components/icons';
import {
  EmptyState,
  GLASS_CARD,
  LoadFailure,
  NoMatches,
  PillTabs,
  SearchPill,
} from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { ActivityTimeline } from './ActivityTimeline';
import { useProjects } from './useOrchestrator';

/** Everything every team ever did, to look up who decided, built, asked or reviewed something. */

const PAGE = 100;

export function HistoryView({
  onOpenRun,
}: {
  onOpenRun: (runId: string) => void;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const [projectId, setProjectId] = useState('');
  const [actor, setActor] = useState('');
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const wanted = useDeferredValue(text.trim());
  const projects = useProjects();
  const people = useQuery({
    queryKey: queryKeys.orchestratorPeople(projectId || null),
    queryFn: () => window.runova.orchestrator.people({ projectId: projectId || null }),
  });
  const query = {
    projectId: projectId || null,
    actor: actor || null,
    kinds: filterKinds(filter),
    text: wanted || null,
  };
  const found = useInfiniteQuery({
    queryKey: queryKeys.orchestratorSearch(query),
    queryFn: ({ pageParam }) =>
      window.runova.orchestrator.activity({ ...query, before: pageParam, limit: PAGE }),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.next,
    placeholderData: (previous) => previous,
  });
  const entries: StoredActivity[] = found.data?.pages.flatMap((page) => page.entries) ?? [];
  const narrowed = Boolean(wanted || projectId || actor || filter !== 'all');
  const nameOf = (id: string): string | undefined =>
    projects.data?.find((project) => project.id === id)?.name;

  return (
    <div className="space-y-3">
      <div className={cn(GLASS_CARD, 'flex flex-wrap items-center gap-2 p-2')}>
        <SearchPill
          label="Search the history"
          placeholder="Search what was said and done"
          value={text}
          onValueChange={setText}
          className="min-w-56 flex-1"
        />
        <Combobox
          ariaLabel="Project"
          placeholder="All projects"
          clearable
          options={(projects.data ?? []).map((project) => ({
            value: project.id,
            label: project.name,
          }))}
          value={projectId}
          onChange={(id) => {
            setProjectId(id);
            setActor('');
          }}
          className="h-8 w-44 text-[12.5px]"
        />
        <Combobox
          ariaLabel="Who"
          placeholder="Anyone"
          clearable
          options={(people.data ?? []).map((person) => ({
            value: person.name,
            label: person.name,
            hint: String(person.entries),
          }))}
          value={actor}
          onChange={setActor}
          className="h-8 w-40 text-[12.5px]"
        />
        <PillTabs
          id="history-kind"
          label="What to show"
          kind="toggle"
          size="xs"
          items={Object.entries(ACTIVITY_FILTERS).map(([value, { label }]) => ({
            value: value as ActivityFilter,
            label,
          }))}
          value={filter}
          onChange={setFilter}
        />
      </div>

      {found.isError ? (
        <LoadFailure message="The history could not be read." retry={() => void found.refetch()} />
      ) : found.isPending ? (
        <div aria-busy="true" className={cn(GLASS_CARD, 'space-y-3 p-4')}>
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} className="h-8" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        narrowed ? (
          <div className={GLASS_CARD}>
            {wanted ? (
              <NoMatches query={wanted} />
            ) : (
              <p className="py-12 text-center text-sm text-muted-foreground">
                Nothing matches these filters.
              </p>
            )}
          </div>
        ) : (
          <EmptyState
            card
            icon={History}
            title="No history yet"
            description="Once a team has worked, you can look up here who decided what, who built it, what they asked and who reviewed it."
          />
        )
      ) : (
        <div className={cn(GLASS_CARD, 'p-4')}>
          <ActivityTimeline
            label="History"
            entries={entries}
            projectName={projectId ? undefined : nameOf}
            onOpenRun={onOpenRun}
          />
          {found.hasNextPage ? (
            <Button
              type="button"
              size="sm"
              variant="soft"
              className="mt-3"
              disabled={found.isFetchingNextPage}
              onClick={() => void found.fetchNextPage()}
            >
              Show older
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
