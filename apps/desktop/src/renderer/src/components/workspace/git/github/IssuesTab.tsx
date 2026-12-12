import type { Project } from '@runova/core';
import type { GithubIssueListItem, GithubIssueListState } from '@shared/apiTypes';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  CircleCheck,
  CircleDot,
  ExternalLink,
  MessageSquare,
  Plus,
  Spinner,
  TriangleAlert,
  Undo,
} from '@/components/icons';
import { EmptyState, PillTabs, SearchPill } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { plural } from './format';
import { HubNotice, LabelChip, ListSkeleton, ListToolbar, PersonAvatar } from './parts';
import { useDebouncedValue, useIssueActions, useIssueList } from './useGithubHub';

const STATE_ITEMS: { value: GithubIssueListState; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
];

const TITLE_LIMIT = 256;

type IssueActions = ReturnType<typeof useIssueActions>;

function NewIssueForm({
  actions,
  onDone,
}: {
  actions: IssueActions;
  onDone: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const titleId = useId();
  const bodyId = useId();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pending = actions.create.isPending;
  const ready = title.trim().length > 0 && !pending;

  function submit(): void {
    if (!ready) return;
    setError(null);
    actions.create.mutate(
      { title: title.trim(), body },
      {
        onSuccess: (result) => {
          if (!result.ok) {
            setError(result.error ?? `${words.name} did not file the issue.`);
            return;
          }
          toast.success(`Issue #${result.number} filed.`, {
            action: result.url
              ? {
                  label: 'Open',
                  onClick: () => void window.runova.shell.openExternal(result.url ?? ''),
                }
              : undefined,
          });
          onDone();
        },
        onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
      },
    );
  }

  return (
    <form
      aria-label="New issue"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onDone();
        }
      }}
      className="mx-4 mt-3 shrink-0 space-y-3 rounded-2xl bg-primary/[0.04] p-4 ring-1 ring-inset ring-primary/20 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1"
    >
      <div className="space-y-1.5">
        <Label htmlFor={titleId} className="text-xs">
          Title
        </Label>
        <Input
          id={titleId}
          autoFocus
          value={title}
          maxLength={TITLE_LIMIT}
          placeholder="What is wrong, or what should change?"
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={bodyId} className="text-xs">
          Description{' '}
          <span className="font-normal text-muted-foreground">(optional, markdown)</span>
        </Label>
        <Textarea
          id={bodyId}
          rows={4}
          value={body}
          placeholder="Steps to reproduce, what you expected, what happened"
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0">{error}</span>
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-[11px] text-muted-foreground">Ctrl+Enter to file it</span>
        <Button type="button" size="sm" variant="ghost" shape="pill" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" shape="pill" disabled={!ready}>
          {pending ? <Spinner className="animate-spin motion-reduce:animate-none" /> : null}
          Create issue
        </Button>
      </div>
    </form>
  );
}

function IssueRow({
  issue,
  actions,
}: {
  issue: GithubIssueListItem;
  actions: IssueActions;
}): React.JSX.Element {
  const { words } = useForge();
  const open = issue.state === 'OPEN';
  const [busy, setBusy] = useState(false);

  async function toggle(): Promise<void> {
    if (open) {
      const sure = await confirmDialog({
        title: `Close issue #${issue.number}?`,
        description: issue.title,
        confirmLabel: 'Close issue',
      });
      if (!sure) return;
    }
    setBusy(true);
    try {
      const result = await actions.setState.mutateAsync({
        number: issue.number,
        state: open ? 'closed' : 'open',
      });
      if (!result.ok) toast.error(result.error ?? `${words.name} did not change the issue.`);
      else toast.success(`Issue #${issue.number} ${open ? 'closed' : 'reopened'}.`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="group flex items-start gap-1 rounded-xl transition-colors hover:bg-foreground/[0.04]">
      <button
        type="button"
        aria-label={`#${issue.number} ${issue.title}`}
        onClick={() => void window.runova.shell.openExternal(issue.url)}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="mt-0.5 shrink-0">
          {open ? (
            <CircleDot className="h-4 w-4 text-success" />
          ) : (
            <CircleCheck className="h-4 w-4 text-primary" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 text-[13px] font-medium leading-snug">{issue.title}</span>
            {issue.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </span>
          <span className="mt-1 block text-[11px] text-muted-foreground">
            #{issue.number}
            {issue.author ? ` by ${issue.author}` : ''} · updated {timeAgo(issue.updatedAt)}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2.5 pt-0.5">
          {issue.assignees.length > 0 ? (
            <span className="flex -space-x-1.5">
              {issue.assignees.map((login) => (
                <PersonAvatar key={login} login={login} label={`Assigned to ${login}`} size="xs" />
              ))}
            </span>
          ) : null}
          {issue.comments > 0 ? (
            <span
              aria-label={plural(issue.comments, 'comment')}
              className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-muted-foreground"
            >
              <MessageSquare className="h-3 w-3" />
              {issue.comments}
            </span>
          ) : null}
        </span>
      </button>
      <div className="mr-1.5 mt-2 flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        <SimpleTooltip label={open ? 'Close issue' : 'Reopen issue'}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`${open ? 'Close' : 'Reopen'} issue #${issue.number}`}
            disabled={busy}
            onClick={() => void toggle()}
          >
            {busy ? (
              <Spinner className="animate-spin motion-reduce:animate-none" />
            ) : open ? (
              <CircleCheck />
            ) : (
              <Undo />
            )}
          </Button>
        </SimpleTooltip>
        <SimpleTooltip label={`Open on ${words.name}`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Open #${issue.number} on ${words.name}`}
            onClick={() => void window.runova.shell.openExternal(issue.url)}
          >
            <ExternalLink />
          </Button>
        </SimpleTooltip>
      </div>
    </li>
  );
}

function IssueList({
  project,
  state,
  search,
  actions,
}: {
  project: Project;
  state: GithubIssueListState;
  search: string;
  actions: IssueActions;
}): React.JSX.Element {
  const query = useIssueList(project.id, state, search);
  const result = query.data;
  if (query.isPending) return <ListSkeleton />;
  if (!result?.ok || !result.data) {
    return (
      <HubNotice
        result={result ?? { onGithub: true, cliAvailable: true, authenticated: true }}
        what="issues"
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (result.data.length === 0) {
    return (
      <EmptyState
        icon={state === 'open' ? CircleCheck : CircleDot}
        title={search ? 'No issues match' : `No ${state} issues`}
        description={
          search
            ? `Nothing ${state} matches "${search}".`
            : state === 'open'
              ? 'Nothing is waiting on anyone right now.'
              : undefined
        }
        className="flex-1"
      />
    );
  }
  return (
    <ul
      aria-label="Issues"
      className={cn(
        'min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2 transition-opacity',
        query.isPlaceholderData && 'opacity-60',
      )}
    >
      {result.data.map((issue) => (
        <IssueRow key={issue.number} issue={issue} actions={actions} />
      ))}
    </ul>
  );
}

/** Issues: the list by state and search, filing a new one, and closing or reopening one. */
export function IssuesTab({ project }: { project: Project }): React.JSX.Element {
  const [state, setState] = useState<GithubIssueListState>('open');
  const [search, setSearch] = useState('');
  const [composing, setComposing] = useState(false);
  const settledSearch = useDebouncedValue(search.trim(), 350);
  const actions = useIssueActions(project.id);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <PillTabs
          id="github-issue-states"
          label="Which issues"
          kind="toggle"
          items={STATE_ITEMS}
          value={state}
          onChange={setState}
        />
        <SearchPill
          type="search"
          label="Search issues"
          placeholder="Search issues"
          value={search}
          onValueChange={setSearch}
          className="ml-auto w-full max-w-64"
        />
        <Button
          size="sm"
          shape="pill"
          variant={composing ? 'soft' : 'default'}
          aria-expanded={composing}
          onClick={() => setComposing((value) => !value)}
        >
          <Plus />
          New issue
        </Button>
      </ListToolbar>
      {composing ? <NewIssueForm actions={actions} onDone={() => setComposing(false)} /> : null}
      <IssueList project={project} state={state} search={settledSearch} actions={actions} />
    </div>
  );
}
