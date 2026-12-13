import {
  type AgentTeam,
  DEFAULT_ORCHESTRATOR_OPTIONS,
  type OrchestratorOptions,
  TEAM_PRESETS,
} from '@runova/core';
import type { OrchestratorPreparation } from '@shared/orchestratorTypes';
import type { RelayTaskCard } from '@shared/relayTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ListTodo, Pencil, Play } from '@/components/icons';
import { LoadFailure, Notice, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { queryKeys } from '@/lib/queryKeys';
import { RunOptionsFields, SwitchRow } from './RunOptionsFields';
import { plural } from './runText';
import { TeamRoster } from './TeamEditor';
import { useProjects, useRunActions, useTeams } from './useOrchestrator';

/** Giving a team its work: which project, what to do, who does it and how. */

export interface StartRequest {
  projectId?: string | null;
  team?: AgentTeam | null;
  /** Start with these tasks ticked, or with a goal when there are none. */
  taskIds?: string[];
}

/** Tasks a team can take: not done yet, and what they need is done or comes along. */
export function openTasks(tasks: readonly RelayTaskCard[]): RelayTaskCard[] {
  return tasks.filter((task) => task.status !== 'done');
}

/** A task's unfinished dependencies that are not part of the run, or null when it can go. */
export function missingFor(
  task: RelayTaskCard,
  picked: ReadonlySet<string>,
  tasks: readonly RelayTaskCard[],
): string[] {
  const byId = new Map(tasks.map((item) => [item.id, item]));
  return task.depends.filter((id) => {
    const other = byId.get(id);
    return other !== undefined && other.status !== 'done' && !picked.has(id);
  });
}

/** Ticks a task together with everything it still needs. */
export function withNeeds(
  id: string,
  picked: ReadonlySet<string>,
  tasks: readonly RelayTaskCard[],
): Set<string> {
  const next = new Set(picked);
  const byId = new Map(tasks.map((item) => [item.id, item]));
  const add = (taskId: string): void => {
    const task = byId.get(taskId);
    if (!task || task.status === 'done' || next.has(taskId)) return;
    next.add(taskId);
    task.depends.forEach(add);
  };
  add(id);
  return next;
}

function TaskPicker({
  tasks,
  picked,
  onChange,
}: {
  tasks: readonly RelayTaskCard[];
  picked: ReadonlySet<string>;
  onChange: (picked: Set<string>) => void;
}): React.JSX.Element {
  const open = openTasks(tasks);
  const all = open.every((task) => picked.has(task.id));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
        <span className="tabular-nums">
          {picked.size} of {plural(open.length, 'open task')} picked
        </span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => onChange(all ? new Set() : new Set(open.map((task) => task.id)))}
        >
          {all ? 'Pick none' : 'Pick all'}
        </Button>
      </div>
      <ul
        aria-label="Tasks for the team"
        className="max-h-56 overflow-y-auto rounded-xl bg-foreground/[0.03] p-1 ring-1 ring-foreground/[0.07] ring-inset"
      >
        {open.map((task) => {
          const on = picked.has(task.id);
          const missing = on ? missingFor(task, picked, tasks) : [];
          return (
            <li key={task.id}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-foreground/[0.04]">
                <Checkbox
                  checked={on}
                  onCheckedChange={() => {
                    if (!on) {
                      onChange(withNeeds(task.id, picked, tasks));
                      return;
                    }
                    const next = new Set(picked);
                    next.delete(task.id);
                    onChange(next);
                  }}
                />
                <span className="font-mono text-[10.5px] font-semibold text-muted-foreground">
                  {task.id}
                </span>
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                {missing.length > 0 ? (
                  <span className="shrink-0 text-[11px] text-warning">
                    needs {missing.join(', ')}
                  </span>
                ) : task.depends.length > 0 ? (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    after {task.depends.join(', ')}
                  </span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Uncommitted({ files }: { files: string[] }): React.JSX.Element | null {
  if (files.length === 0) return null;
  const shown = files.slice(0, 3).join(', ');
  return (
    <Notice tone="warning" size="sm">
      The team starts from your last commit, so it does not see{' '}
      {plural(files.length, 'changed file')} ({shown}
      {files.length > 3 ? ` and ${files.length - 3} more` : ''}). Commit first if it should.
    </Notice>
  );
}

function StartForm({
  request,
  onStarted,
  onClose,
}: {
  request: StartRequest;
  onStarted: (runId: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const projects = useProjects();
  const teams = useTeams();
  const [chosen, setChosen] = useState<string | null>(request.projectId ?? null);
  const projectId = chosen ?? (projects.data?.length === 1 ? (projects.data[0]?.id ?? null) : null);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Start a team</DialogTitle>
        <DialogDescription>
          The head splits the work, the agents write tests and code, and somebody else reviews it.
        </DialogDescription>
      </DialogHeader>
      {projects.isError || teams.isError ? (
        <LoadFailure
          message="Your projects and teams could not be read."
          retry={() => {
            void projects.refetch();
            void teams.refetch();
          }}
        />
      ) : projects.isPending || teams.isPending ? (
        <div aria-busy="true" className="space-y-3">
          <Skeleton className="h-9" />
          <Skeleton className="h-24" />
        </div>
      ) : projectId ? (
        <ProjectForm
          // Everything below belongs to one project: its board, its commands, its last choices.
          key={projectId}
          projectId={projectId}
          projects={projects.data}
          teams={[...teams.data, ...TEAM_PRESETS]}
          request={request}
          onProject={setChosen}
          onStarted={onStarted}
          onClose={onClose}
        />
      ) : (
        <ProjectPicker projects={projects.data} value="" onChange={setChosen} />
      )}
    </>
  );
}

function ProjectPicker({
  projects,
  value,
  onChange,
}: {
  projects: { id: string; name: string; folderPath: string }[];
  value: string;
  onChange: (projectId: string) => void;
}): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="team-project">Project</Label>
      <Combobox
        id="team-project"
        placeholder="Pick a project"
        emptyText="No projects yet."
        options={projects.map((project) => ({
          value: project.id,
          label: project.name,
          description: project.folderPath,
          keepDescriptionEnd: true,
        }))}
        value={value}
        onChange={(id) => id && onChange(id)}
      />
    </div>
  );
}

function ProjectForm(props: {
  projectId: string;
  projects: { id: string; name: string; folderPath: string }[];
  teams: AgentTeam[];
  request: StartRequest;
  onProject: (projectId: string) => void;
  onStarted: (runId: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { projectId } = props;
  const settings = useQuery({
    queryKey: queryKeys.orchestratorSettings(projectId),
    queryFn: () => window.runova.orchestrator.settings(projectId),
  });
  const preparation = useQuery({
    queryKey: queryKeys.orchestratorPreparation(projectId),
    queryFn: () => window.runova.orchestrator.prepare(projectId),
    // Files change between two looks at this dialog.
    staleTime: 0,
  });
  const board = useQuery({
    queryKey: queryKeys.relayBoard(projectId),
    queryFn: () => window.runova.relay.board(projectId),
  });
  const queries = [settings, preparation, board];

  if (queries.some((query) => query.isError)) {
    return (
      <>
        <ProjectPicker projects={props.projects} value={projectId} onChange={props.onProject} />
        <LoadFailure
          message="This project could not be read."
          retry={() => {
            for (const query of queries) void query.refetch();
          }}
        />
      </>
    );
  }
  if (!settings.data || !preparation.data || !board.data) {
    return (
      <div aria-busy="true" className="space-y-3">
        <ProjectPicker projects={props.projects} value={projectId} onChange={props.onProject} />
        <Skeleton className="h-24" />
        <Skeleton className="h-9" />
      </div>
    );
  }
  const { commandsChosen, options } = settings.data;
  return (
    <WorkForm
      {...props}
      preparation={preparation.data}
      tasks={board.data.tasks}
      teamId={settings.data.teamId}
      worktrees={settings.data.worktrees}
      options={{
        ...DEFAULT_ORCHESTRATOR_OPTIONS,
        ...options,
        ...(commandsChosen
          ? {}
          : {
              testCommand: preparation.data.commands.test,
              setupCommand: preparation.data.commands.setup,
            }),
      }}
    />
  );
}

function WorkForm({
  projectId,
  projects,
  teams,
  request,
  preparation,
  tasks,
  teamId,
  worktrees: savedWorktrees,
  options: savedOptions,
  onProject,
  onStarted,
  onClose,
}: {
  projectId: string;
  projects: { id: string; name: string; folderPath: string }[];
  teams: AgentTeam[];
  request: StartRequest;
  preparation: OrchestratorPreparation;
  tasks: RelayTaskCard[];
  teamId: string | null;
  worktrees: boolean;
  options: OrchestratorOptions;
  onProject: (projectId: string) => void;
  onStarted: (runId: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const { start } = useRunActions();
  const open = useMemo(() => openTasks(tasks), [tasks]);
  const [from, setFrom] = useState<'goal' | 'tasks'>(
    (request.taskIds?.length ?? 0) > 0 ? 'tasks' : 'goal',
  );
  const [goal, setGoal] = useState('');
  const [picked, setPicked] = useState<Set<string>>(
    () =>
      new Set(
        request.taskIds?.length
          ? request.taskIds.filter((id) => open.some((task) => task.id === id))
          : open.map((task) => task.id),
      ),
  );
  const [team, setTeam] = useState<AgentTeam>(
    () =>
      request.team ??
      teams.find((item) => item.id === teamId) ??
      teams[0] ??
      (TEAM_PRESETS[0] as AgentTeam),
  );
  const [worktrees, setWorktrees] = useState(savedWorktrees);
  const [options, setOptions] = useState(savedOptions);
  const [starting, setStarting] = useState(false);

  const blocker = preparation.worktreesBlocker;
  const lanes = worktrees && !blocker;
  const missing = open.filter(
    (task) => picked.has(task.id) && missingFor(task, picked, tasks).length > 0,
  );
  const ready =
    from === 'goal' ? goal.trim() !== '' : picked.size > 0 && missing.length === 0 && !starting;

  async function submit(): Promise<void> {
    setStarting(true);
    const clean: OrchestratorOptions = {
      ...options,
      testCommand: options.testCommand?.trim() || null,
      setupCommand: options.setupCommand?.trim() || null,
    };
    // The next run on this project starts from the same choices.
    void window.runova.orchestrator
      .saveSettings(projectId, { teamId: team.id, worktrees, options: clean })
      .then((next) => queryClient.setQueryData(queryKeys.orchestratorSettings(projectId), next))
      .catch(() => undefined);
    const runId = await start({
      projectId,
      team,
      worktrees: lanes,
      options: clean,
      ...(from === 'goal' ? { goal: goal.trim() } : { taskIds: [...picked] }),
    });
    setStarting(false);
    if (runId) onStarted(runId);
  }

  return (
    <>
      <form
        id="start-team"
        className="-mx-2 min-h-0 space-y-4 overflow-y-auto px-2 pb-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !starting) void submit();
        }}
      >
        <ProjectPicker projects={projects} value={projectId} onChange={onProject} />

        <div className="space-y-2">
          <PillTabs
            id="team-work"
            label="What to work on"
            kind="toggle"
            items={[
              { value: 'goal', label: 'Describe a goal', icon: <Pencil /> },
              {
                value: 'tasks',
                label: 'Take tasks from the board',
                icon: <ListTodo />,
                count: open.length,
              },
            ]}
            value={from}
            onChange={setFrom}
          />
          {from === 'goal' ? (
            <Textarea
              autoFocus
              aria-label="Goal"
              rows={4}
              value={goal}
              maxLength={20_000}
              placeholder="What should be there when the team is done? For example: Let customers pay by card, and send them a receipt. The head turns this into tasks on the board."
              onChange={(event) => setGoal(event.target.value)}
            />
          ) : open.length === 0 ? (
            <p className="rounded-xl bg-foreground/[0.03] px-3 py-5 text-center text-[12.5px] text-muted-foreground">
              There are no open tasks on this board. Describe a goal, and the head writes them.
            </p>
          ) : (
            <TaskPicker tasks={tasks} picked={picked} onChange={setPicked} />
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="team-team">Team</Label>
          <Combobox
            id="team-team"
            options={teams.map((item) => ({
              value: item.id,
              label: item.name,
              description: item.description || undefined,
            }))}
            value={team.id}
            onChange={(id) => setTeam(teams.find((item) => item.id === id) ?? team)}
          />
          <TeamRoster team={team} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="team-test-command">Test command</Label>
          <Input
            id="team-test-command"
            value={options.testCommand ?? ''}
            placeholder="None. Runova then takes the agents at their word."
            spellCheck={false}
            className="font-mono text-[12.5px]"
            onChange={(event) => setOptions({ ...options, testCommand: event.target.value })}
          />
          <p className="text-[11px] leading-snug text-muted-foreground">
            Runova runs this itself: new tests have to fail first, and pass once the code is there.
          </p>
        </div>

        <div className="rounded-xl bg-foreground/[0.03] px-3 py-1.5 ring-1 ring-foreground/[0.07] ring-inset">
          <RunOptionsFields
            options={options}
            blocker={blocker ?? (worktrees ? null : 'This needs a folder for each task.')}
            onChange={(patch) => setOptions({ ...options, ...patch })}
          />
          <SwitchRow
            label="A folder for each task"
            hint={
              blocker
                ? undefined
                : 'Agents work in copies of the project. Your own files change only when you land the work.'
            }
            checked={lanes}
            disabled={blocker !== null}
            onChange={setWorktrees}
          />
          {lanes ? (
            <div className="space-y-1.5 py-1.5">
              <Label htmlFor="team-setup-command" className="text-[12.5px]">
                Run in each new folder
              </Label>
              <Input
                id="team-setup-command"
                value={options.setupCommand ?? ''}
                placeholder="Nothing, such as when there is nothing to install"
                spellCheck={false}
                className="h-8 font-mono text-[12px]"
                onChange={(event) => setOptions({ ...options, setupCommand: event.target.value })}
              />
            </div>
          ) : null}
        </div>
        {lanes ? <Uncommitted files={preparation.uncommitted} /> : null}
        {preparation.claudeTrusts === false &&
        team.members.some(
          (member) =>
            member.cliId === 'claude-code' && member.duties.some((duty) => duty !== 'review'),
        ) ? (
          <Notice tone="warning" size="sm">
            Claude Code has not been told to trust this project, so each agent stops at that
            question first. Open Claude Code here once and say yes, or answer it in the agents'
            terminals.
          </Notice>
        ) : null}
      </form>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form="start-team" disabled={!ready || starting}>
          <Play /> Start team
        </Button>
      </DialogFooter>
    </>
  );
}

export function StartRunDialog({
  request,
  onStarted,
  onClose,
}: {
  /** Null: closed. */
  request: StartRequest | null;
  onStarted: (runId: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        {request ? <StartForm request={request} onStarted={onStarted} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
