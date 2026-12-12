import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DiagramProject, History, Play, Users } from '@/components/icons';
import { HistoryView } from '@/components/orchestrator/HistoryView';
import { RunsView } from '@/components/orchestrator/RunsView';
import { RunView } from '@/components/orchestrator/RunView';
import { type StartRequest, StartRunDialog } from '@/components/orchestrator/StartRunDialog';
import { TeamsView } from '@/components/orchestrator/TeamsView';
import { useAllRuns, useProjects } from '@/components/orchestrator/useOrchestrator';
import { EmptyState, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { usePageHeader } from '@/stores/pageHeaderStore';

type Tab = 'runs' | 'teams' | 'history';
const TABS: readonly string[] = ['runs', 'teams', 'history'] satisfies Tab[];

/** Orchestrator (E150): teams of agents under a head, the runs they do, and all they ever did. */
export default function OrchestratorPage(): React.JSX.Element {
  usePageHeader(
    'Orchestrator',
    'One agent leads, the others write tests, build and review. You see every step and land the result.',
  );
  const [params, setParams] = useSearchParams();
  const [starting, setStarting] = useState<StartRequest | null>(null);
  const { runs, pending, failed, retry } = useAllRuns();
  const projects = useProjects();
  const projectName = (id: string): string | undefined =>
    projects.data?.find((project) => project.id === id)?.name;

  const wanted = params.get('tab') ?? '';
  const tab = (TABS.includes(wanted) ? wanted : 'runs') as Tab;
  const runId = params.get('run');
  const info = runId ? runs.find((run) => run.id === runId) : undefined;
  const openRun = (id: string): void => setParams({ run: id });

  const dialog = (
    <StartRunDialog
      request={starting}
      onClose={() => setStarting(null)}
      onStarted={(id) => {
        setStarting(null);
        openRun(id);
      }}
    />
  );

  if (runId && info) {
    return (
      <div className="p-2">
        <RunView
          key={info.id}
          info={info}
          projectName={projectName(info.projectId)}
          onBack={() => setParams({})}
        />
        {dialog}
      </div>
    );
  }

  return (
    <div className="space-y-4 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PillTabs
          id="orchestrator"
          label="Orchestrator"
          items={[
            { value: 'runs', label: 'Runs', icon: <DiagramProject /> },
            { value: 'teams', label: 'Teams', icon: <Users /> },
            { value: 'history', label: 'History', icon: <History /> },
          ]}
          value={tab}
          onChange={(next) => setParams(next === 'runs' ? {} : { tab: next })}
        />
        <Button type="button" onClick={() => setStarting({})}>
          <Play /> Start a team
        </Button>
      </div>
      {runId && !pending ? (
        <EmptyState
          card
          size="sm"
          icon={DiagramProject}
          title="That run is gone"
          description="It was deleted from the history."
          action={
            <Button type="button" size="sm" variant="soft" onClick={() => setParams({})}>
              Show all runs
            </Button>
          }
        />
      ) : tab === 'teams' ? (
        <TeamsView onStart={(team) => setStarting({ team })} />
      ) : tab === 'history' ? (
        <HistoryView onOpenRun={openRun} />
      ) : (
        <RunsView
          runs={runs}
          pending={pending}
          failed={failed}
          retry={retry}
          projectName={projectName}
          onOpen={openRun}
          onStart={() => setStarting({})}
          onTeams={() => setParams({ tab: 'teams' })}
        />
      )}
      {dialog}
    </div>
  );
}
