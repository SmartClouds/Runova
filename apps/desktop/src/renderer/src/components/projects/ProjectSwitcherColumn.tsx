import type { Project } from '@runova/core';
import { useQuery } from '@tanstack/react-query';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { AnglesLeft, AnglesRight, GridLarge, Search } from '@/components/icons';
import { GLASS_CARD } from '@/components/pageKit';
import { ProjectIcon } from '@/components/projects/ProjectIcon';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { AgentStatusDot } from '@/components/workspace/AgentStatusDot';
import { useDiffrayInstalled } from '@/hooks/useDiffrayInstalled';
import { switchTarget } from '@/lib/projectDetailTab';
import { hiddenProjectSections } from '@/lib/projectSections';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { attentionStatus, useAgentStatusStore } from '@/stores/agentStatusStore';
import { useProjectColumnStore } from '@/stores/projectColumnStore';
import { commandForEvent, useShortcutStore } from '@/stores/shortcutStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/**
 * The projects a user can switch to from a project's page, in the order the Projects page shows
 * them: pinned first, then the rest, each in the saved order. Archived projects stay out, except
 * the one that is open, so it does not vanish from under the user.
 */
function switcherOrder(projects: readonly Project[], currentId: string | null): Project[] {
  const live = projects.filter((p) => !p.archived);
  const ordered = [...live.filter((p) => p.pinned), ...live.filter((p) => !p.pinned)];
  const current = projects.find((p) => p.id === currentId);
  if (current?.archived) ordered.push(current);
  return ordered;
}

export interface ProjectSwitcher {
  /** Every project the user can switch to, in list order. */
  projects: Project[];
  currentId: string | null;
  /** Opens the project on the section that is open now, or Overview when it has no such section. */
  switchTo: (project: Project) => void;
}

/** What the project column and the header's switcher share: the list and the way to move. */
export function useProjectSwitcher(): ProjectSwitcher {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const diffrayInstalled = useDiffrayInstalled();
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects,
    queryFn: () => window.runova.projects.list(),
  });
  const currentId = projectId ?? null;
  const projects = useMemo(
    () => switcherOrder(projectsQuery.data ?? [], currentId),
    [projectsQuery.data, currentId],
  );

  function switchTo(project: Project): void {
    if (project.id === currentId) return;
    navigate(
      switchTarget(searchParams, project.id, hiddenProjectSections(project, diffrayInstalled)),
    );
  }

  return { projects, currentId, switchTo };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLElement && target.isContentEditable;
}

function isDialogOpen(): boolean {
  return document.querySelector('[role="dialog"][data-state="open"]') !== null;
}

/** Ctrl+Alt+Up and Down (by default) step to the project above or below in the list. */
function useProjectStepShortcuts({ projects, currentId, switchTo }: ProjectSwitcher): void {
  const latest = useRef({ projects, currentId, switchTo });
  latest.current = { projects, currentId, switchTo };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing || isDialogOpen()) return;
      // A terminal keeps its keys.
      if (event.target instanceof Element && event.target.closest('.xterm')) return;
      const id = commandForEvent(
        event,
        useShortcutStore.getState().overrides,
        isTypingTarget(event.target),
        'project',
      );
      if (!id) return;
      event.preventDefault();
      const { projects: list, currentId: current, switchTo: open } = latest.current;
      const index = list.findIndex((p) => p.id === current);
      const next = list[index + (id === 'project.next' ? 1 : -1)];
      if (index >= 0 && next) open(next);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/** The strongest agent state across the project's Workspace terminals, or null when all are idle. */
function useProjectAttention(projectId: string) {
  const tabIds = useWorkspaceStore(
    useShallow((s) =>
      Object.values(s.workspaces[projectId]?.tabs ?? {})
        .filter((t) => t.kind === 'terminal')
        .map((t) => t.id),
    ),
  );
  return useAgentStatusStore((s) => attentionStatus(tabIds.map((id) => s.statuses[id] ?? 'idle')));
}

/** The small grey label above a group of rows. */
function GroupLabel({ children, folded }: { children: string; folded: boolean }) {
  if (folded) {
    return <div aria-hidden className="mx-auto my-1.5 h-px w-5 bg-foreground/[0.1]" />;
  }
  return (
    <div className="px-2.5 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
      {children}
    </div>
  );
}

function ProjectRow({
  project,
  active,
  folded,
  onPick,
}: {
  project: Project;
  active: boolean;
  folded: boolean;
  onPick: () => void;
}): React.JSX.Element {
  const reduceMotion = useReducedMotion();
  const attention = useProjectAttention(project.id);
  const transition = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 420, damping: 32 };

  const row = (
    <button
      type="button"
      data-project-name={project.name}
      aria-current={active ? 'page' : undefined}
      aria-label={folded ? project.name : undefined}
      onClick={onPick}
      className={cn(
        'relative isolate flex h-9 w-full shrink-0 cursor-pointer items-center rounded-lg text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        folded ? 'justify-center px-0' : 'gap-2.5 px-2',
        active
          ? 'font-medium text-foreground'
          : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
      )}
    >
      {active && (
        <motion.span
          aria-hidden
          // Its own id per width, so folding starts a fresh pill rather than morphing the wide one.
          layoutId={folded ? 'project-switcher-active-folded' : 'project-switcher-active'}
          transition={transition}
          className="absolute inset-0 -z-10 rounded-lg bg-primary/12"
        >
          <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.7)]" />
        </motion.span>
      )}
      <span className="relative shrink-0">
        <ProjectIcon
          iconDataUrl={project.iconDataUrl}
          bgColor={project.iconBgColor}
          iconColor={project.iconColor}
          className={cn('h-6 w-6 rounded-md', active && 'ring-1 ring-primary/40')}
          glyphClassName="h-3 w-3"
        />
        {folded && attention ? (
          <span className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-background ring-1 ring-foreground/[0.08]">
            <AgentStatusDot status={attention} className="h-2 w-2" />
          </span>
        ) : null}
      </span>
      {folded ? null : (
        <>
          <span className="min-w-0 flex-1 truncate text-left">{project.name}</span>
          {attention ? <AgentStatusDot status={attention} /> : null}
        </>
      )}
    </button>
  );

  return folded ? (
    <SimpleTooltip label={project.name} side="right">
      {row}
    </SimpleTooltip>
  ) : (
    row
  );
}

/**
 * The project page's left-hand column: every project, one click away, opening on the section the
 * user is already on. It folds down to icon tiles when the page needs the room, and the choice
 * is kept. Below `lg` there is no room for it, and the header's switcher does the job.
 */
export function ProjectSwitcherColumn({ className }: { className?: string }): React.JSX.Element {
  const switcher = useProjectSwitcher();
  const { projects, currentId, switchTo } = switcher;
  useProjectStepShortcuts(switcher);
  const navigate = useNavigate();
  const folded = useProjectColumnStore((s) => s.folded);
  const toggleFolded = useProjectColumnStore((s) => s.toggleFolded);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [focusSearch, setFocusSearch] = useState(false);

  useEffect(() => {
    if (folded || !focusSearch) return;
    searchRef.current?.focus();
    setFocusSearch(false);
  }, [folded, focusSearch]);

  const needle = folded ? '' : query.trim().toLowerCase();
  const shown = needle
    ? projects.filter((p) =>
        `${p.name} ${p.folderPath} ${p.tags.join(' ')}`.toLowerCase().includes(needle),
      )
    : projects;
  const pinned = shown.filter((p) => p.pinned && !p.archived);
  const rest = shown.filter((p) => !(p.pinned && !p.archived));

  function row(project: Project): React.JSX.Element {
    return (
      <li key={project.id}>
        <ProjectRow
          project={project}
          active={project.id === currentId}
          folded={folded}
          onPick={() => switchTo(project)}
        />
      </li>
    );
  }

  return (
    <nav
      aria-label="Switch project"
      className={cn(
        GLASS_CARD,
        'hidden min-h-0 shrink-0 flex-col p-1.5 lg:sticky lg:top-2 lg:flex lg:max-h-[calc(100vh-5rem)] lg:self-start',
        folded ? 'w-14' : 'w-56',
        className,
      )}
    >
      <div className="shrink-0 p-0.5">
        {folded ? (
          <SimpleTooltip label="Find a project" side="right">
            <button
              type="button"
              aria-label="Find a project"
              onClick={() => {
                toggleFolded();
                setFocusSearch(true);
              }}
              className="search-pill mx-auto flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          </SimpleTooltip>
        ) : (
          <div className="search-pill flex h-8 items-center gap-2 rounded-full pl-3 pr-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Find a project"
              placeholder="Find a project…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.stopPropagation();
                  setQuery('');
                }
                if (event.key === 'Enter' && shown[0]) switchTo(shown[0]);
              }}
              className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            />
          </div>
        )}
      </div>

      <LayoutGroup id="project-switcher">
        <div className="rail-scroll -mr-1 mt-1 min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-1">
          {pinned.length > 0 ? (
            <>
              <GroupLabel folded={folded}>Pinned</GroupLabel>
              <ul className="flex flex-col gap-px">{pinned.map(row)}</ul>
            </>
          ) : null}
          {rest.length > 0 ? (
            <>
              {pinned.length > 0 || !folded ? (
                <GroupLabel folded={folded}>Projects</GroupLabel>
              ) : null}
              <ul className="flex flex-col gap-px">{rest.map(row)}</ul>
            </>
          ) : null}
          {needle && shown.length === 0 ? (
            <p className="px-2.5 py-6 text-center text-xs text-muted-foreground">
              No matching project
            </p>
          ) : null}
        </div>
      </LayoutGroup>

      <div
        className={cn(
          'mt-1.5 flex shrink-0 items-center gap-1 pt-1.5 shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]',
          folded ? 'flex-col' : 'flex-row',
        )}
      >
        <SimpleTooltip label={folded ? 'All projects' : null} side="right">
          <button
            type="button"
            aria-label="All projects"
            onClick={() => navigate('/projects')}
            className={cn(
              'flex h-8 cursor-pointer items-center gap-2 rounded-lg text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              folded ? 'w-8 justify-center' : 'min-w-0 flex-1 px-2.5',
            )}
          >
            <GridLarge className="h-3.5 w-3.5 shrink-0" />
            {folded ? null : <span className="truncate">All projects</span>}
          </button>
        </SimpleTooltip>
        <SimpleTooltip
          label={folded ? 'Open the project list' : 'Fold the project list'}
          side="right"
        >
          <button
            type="button"
            aria-label={folded ? 'Open the project list' : 'Fold the project list'}
            onClick={toggleFolded}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {folded ? (
              <AnglesRight className="h-3.5 w-3.5" />
            ) : (
              <AnglesLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </SimpleTooltip>
      </div>
    </nav>
  );
}
