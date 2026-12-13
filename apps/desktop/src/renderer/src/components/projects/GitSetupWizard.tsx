import { type ForgeKind, forgeWords, gitlabProblemWithPath, serverHost } from '@runova/core';
import type { GithubAccount, GithubRepoInfo, GithubRepoLookup } from '@shared/apiTypes';
import type { GitlabConnectionSummary, GitlabVisibility } from '@shared/gitlabTypes';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ForgeIcon } from '@/components/forge/ForgeIcon';
import { openConnectGitlab, openGitlabUnlock } from '@/components/forge/gitlabDialogsStore';
import { type HostCard, HostCards } from '@/components/forge/HostCards';
import { useGitlabConnections } from '@/components/forge/useGitlabConnections';
import { GithubOwnerAvatar } from '@/components/github/GithubOwnerAvatar';
import { useGhSetupActions } from '@/components/github/notifications';
import {
  Check,
  CircleCheck,
  CloudUpload,
  ExternalLink,
  GitBranch,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Spinner,
  Users,
} from '@/components/icons';
import { Notice } from '@/components/pageKit';
import { Badge } from '@/components/ui/badge';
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
import { OverflowScroll } from '@/components/ui/overflow-scroll';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';

/**
 * Each step of the wizard shows its own spinner in the button that is running, so these
 * writes opt out of the app-wide loading overlay (see `useAppLoadingOverlay`).
 */
const GIT_SETUP_META = { silentLoading: true } as const;

/** Both hosts swap anything outside this set for a dash, so do the same up front. */
function suggestRepoName(folderPath: string): string {
  const base = folderPath.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}

type Step = 'init' | 'publish' | 'done';

/** The card for GitHub. Every other choice is the id of a GitLab connection. */
const GITHUB = 'github';

interface Place {
  value: string;
  label: string;
  icon?: React.ReactNode;
  hint?: string;
  /** The most open a project there may be. */
  visibility: GitlabVisibility;
}

const VISIBILITIES: {
  value: GitlabVisibility;
  title: string;
  icon: React.ReactNode;
  detail: Record<ForgeKind, string>;
}[] = [
  {
    value: 'private',
    title: 'Private',
    icon: <Lock />,
    detail: { github: 'You and people you add', gitlab: 'Members only' },
  },
  {
    value: 'internal',
    title: 'Internal',
    icon: <Users />,
    detail: { github: '', gitlab: 'Anyone signed in there' },
  },
  {
    value: 'public',
    title: 'Public',
    icon: <Globe />,
    detail: { github: 'Everyone', gitlab: 'Everyone' },
  },
];

/** The ways a project can be seen, no more open than where it is created. */
function visibilitiesFor(kind: ForgeKind, place: Place | undefined): typeof VISIBILITIES {
  const order = VISIBILITIES.map((one) => one.value);
  const most = order.indexOf(place?.visibility ?? 'public');
  return VISIBILITIES.filter(
    (one, index) => index <= most && (kind === 'gitlab' || one.value !== 'internal'),
  );
}

function hostCards(
  account: GithubAccount | undefined,
  connections: readonly GitlabConnectionSummary[],
): HostCard[] {
  return [
    {
      value: GITHUB,
      icon: <ForgeIcon kind="github" />,
      title: 'GitHub',
      detail: !account
        ? 'Checking the sign-in…'
        : account.authenticated
          ? `Signed in as @${account.login}`
          : account.cliAvailable
            ? 'Not signed in'
            : 'Needs the GitHub CLI',
    },
    ...connections.map((one) => ({
      value: one.id,
      icon: <ForgeIcon kind="gitlab" />,
      title: serverHost(one.baseUrl) === 'gitlab.com' ? 'GitLab.com' : serverHost(one.baseUrl),
      detail: one.locked
        ? 'Locked with your passkey'
        : one.problem
          ? 'Needs a new token'
          : `Signed in as @${one.username}`,
    })),
  ];
}

export function GitSetupWizard({
  projectId,
  folderPath,
  isRepo,
  currentBranch,
  open,
  onOpenChange,
}: {
  projectId: string;
  folderPath: string;
  /** True when the folder already has a repository, so the wizard skips straight to publishing. */
  isRepo: boolean;
  /** Branch of an existing repo, used to name what was pushed on the last step. */
  currentBranch: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const ghSetup = useGhSetupActions();

  const [step, setStep] = useState<Step>(isRepo ? 'publish' : 'init');
  const [branch, setBranch] = useState('master');
  const [initialCommit, setInitialCommit] = useState(true);
  const [commitMessage, setCommitMessage] = useState('Initial commit');

  /** Null until the user picks one, so the best default can wait for both lists to load. */
  const [picked, setPicked] = useState<string | null>(null);
  const [owner, setOwner] = useState('');
  const [repoName, setRepoName] = useState('');
  const [visibility, setVisibility] = useState<GitlabVisibility>('private');
  const [description, setDescription] = useState('');
  const [useSsh, setUseSsh] = useState(false);
  const [lookup, setLookup] = useState<GithubRepoLookup | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [finished, setFinished] = useState<{ url: string | null; kind: ForgeKind } | null>(null);
  /** Kept so the last step can name the branch even after the status query refreshes. */
  const pushedBranch = useRef<string | null>(null);

  const publishing = open && step === 'publish' && !manualMode;
  const accountQuery = useQuery({
    queryKey: queryKeys.githubAccount,
    queryFn: () => window.runova.git.githubAccount(),
    enabled: publishing,
    staleTime: 60_000,
  });
  const connectionsQuery = useGitlabConnections(publishing);
  const account = accountQuery.data;
  const connections = connectionsQuery.data ?? [];

  // A server that was connected from here is the one the user is about to publish to.
  const known = useRef<number | null>(null);
  const count = connectionsQuery.data?.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change in the count matters
  useEffect(() => {
    if (count === undefined) return;
    if (known.current !== null && count > known.current) choose(connections.at(-1)?.id ?? GITHUB);
    known.current = count;
  }, [count]);

  const fallback = account && !account.authenticated ? (connections[0]?.id ?? GITHUB) : GITHUB;
  const host = picked ?? fallback;
  const connection = connections.find((one) => one.id === host);
  const kind: ForgeKind = connection ? 'gitlab' : 'github';
  const words = forgeWords(kind);

  const namespacesQuery = useQuery({
    queryKey: queryKeys.gitlabNamespaces(connection?.id ?? ''),
    queryFn: () => window.runova.gitlab.namespaces(connection?.id ?? ''),
    enabled: publishing && connection !== undefined && !connection.locked,
    staleTime: 60_000,
    meta: GIT_SETUP_META,
  });

  const places: Place[] = connection
    ? (namespacesQuery.data ?? []).map((one) => ({
        value: one.path,
        label: one.kind === 'user' ? `${one.name} (your own projects)` : one.name,
        visibility: one.visibility,
      }))
    : (account?.owners ?? []).map((one) => ({
        value: one.login,
        label: one.login,
        icon: <GithubOwnerAvatar owner={one} />,
        hint: one.type === 'user' ? 'Your account' : undefined,
        visibility: 'public',
      }));
  // The account itself is the sensible default, and it is always first in the list.
  const place = places.find((one) => one.value === owner) ?? places[0];
  const visible = visibilitiesFor(kind, place);
  const shown = visible.some((one) => one.value === visibility) ? visibility : 'private';

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the whole wizard each time it opens, not on every field change
  useEffect(() => {
    if (!open) return;
    setStep(isRepo ? 'publish' : 'init');
    setBranch('master');
    setInitialCommit(true);
    setCommitMessage('Initial commit');
    setPicked(null);
    setOwner('');
    setRepoName(suggestRepoName(folderPath));
    setVisibility('private');
    setDescription('');
    setUseSsh(false);
    setLookup(null);
    setManualUrl('');
    setManualMode(false);
    setFinished(null);
    pushedBranch.current = null;
  }, [open]);

  function choose(value: string): void {
    setPicked(value);
    setOwner('');
    setLookup(null);
  }

  function refreshGitState(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.gitStatus(projectId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.pullRequest(projectId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.pipelineStatus(projectId) });
  }

  const initMutation = useMutation({
    mutationFn: () => window.runova.git.init({ projectId, branch, initialCommit, commitMessage }),
    onSuccess: (result) => {
      refreshGitState();
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      pushedBranch.current = branch;
      setStep('publish');
    },
    meta: GIT_SETUP_META,
  });

  const target = { namespace: place?.value ?? '', name: repoName.trim() };

  const lookupMutation = useMutation({
    mutationFn: () =>
      connection
        ? window.runova.gitlab.lookupProject({ connectionId: connection.id, ...target })
        : window.runova.git.lookupGithubRepo(target.namespace, target.name),
    onSuccess: (result) => {
      setLookup(result);
      if (!result.ok) toast.error(result.error ?? `Could not reach ${words.name}.`);
    },
    meta: GIT_SETUP_META,
  });

  async function createRepo(): Promise<GithubRepoInfo> {
    const created = connection
      ? await window.runova.gitlab.createProject({
          connectionId: connection.id,
          ...target,
          visibility: shown,
          description,
        })
      : await window.runova.git.createGithubRepo({
          owner: target.namespace,
          name: target.name,
          isPrivate: shown === 'private',
          description,
        });
    if (!created.ok || !created.repo) {
      throw new Error(
        created.error ?? `Could not create the ${words.repository} on ${words.name}.`,
      );
    }
    return created.repo;
  }

  const connectMutation = useMutation({
    mutationFn: async (): Promise<{ message: string; repoUrl: string | null }> => {
      const repo = manualMode ? null : (lookup?.repo ?? (await createRepo()));
      const url = repo ? (useSsh ? repo.sshUrl : repo.cloneUrl) : manualUrl.trim();
      const result = await window.runova.git.connectRemote({ projectId, url, push: true });
      if (!result.ok) throw new Error(result.message);
      return { message: result.message, repoUrl: repo?.htmlUrl ?? null };
    },
    onSuccess: ({ message, repoUrl }) => {
      refreshGitState();
      toast.success(message);
      setFinished({ url: repoUrl, kind });
      setStep('done');
    },
    onError: (error: Error) => {
      refreshGitState();
      toast.error(error.message || 'Could not connect the repository.');
    },
    meta: GIT_SETUP_META,
  });

  const repoExists = lookup?.ok === true && lookup.exists;
  const repoMissing = lookup?.ok === true && !lookup.exists;
  const nameProblem = kind === 'gitlab' && target.name ? gitlabProblemWithPath(target.name) : null;
  const canLookUp = target.namespace !== '' && target.name !== '' && nameProblem === null;

  /** What stands between the chosen host and its form, or null when the form can show. */
  function obstacle(): React.JSX.Element | null {
    if (connection) {
      if (connection.locked) {
        return (
          <Notice
            tone="warning"
            icon={Lock}
            action={
              <Button size="xs" variant="soft" onClick={openGitlabUnlock}>
                Unlock
              </Button>
            }
          >
            The token for {serverHost(connection.baseUrl)} is locked with your Servers passkey.
          </Notice>
        );
      }
      if (namespacesQuery.isError || connection.problem) {
        return (
          <Notice
            tone="destructive"
            action={
              <Button
                size="xs"
                variant="soft"
                onClick={() => openConnectGitlab({ server: connection.baseUrl })}
              >
                Replace token
              </Button>
            }
          >
            {connection.problem ??
              `Could not read your groups on ${serverHost(connection.baseUrl)}.`}
          </Notice>
        );
      }
      return null;
    }
    if (!account || account.authenticated) return null;
    return (
      <Notice
        tone="warning"
        action={
          <>
            <Button
              size="xs"
              variant="soft"
              onClick={account.cliAvailable ? ghSetup.signIn : ghSetup.install}
            >
              {account.cliAvailable ? 'Sign in with gh' : 'Install the GitHub CLI'}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={accountQuery.isFetching}
              onClick={() => void accountQuery.refetch()}
            >
              <RefreshCw /> Check again
            </Button>
          </>
        }
      >
        <p className="font-medium">
          {account.cliAvailable
            ? 'The GitHub CLI is not signed in.'
            : 'The GitHub CLI (gh) is not installed.'}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          It is what lists your organizations and creates repositories on GitHub.
        </p>
      </Notice>
    );
  }

  function publishForm(): React.JSX.Element {
    const blocked = obstacle();
    if (blocked) return blocked;
    const loading = connection ? namespacesQuery.isPending : accountQuery.isPending;
    if (loading) {
      return (
        <div className="space-y-3" aria-busy aria-label={`Reading your ${words.name} account`}>
          <Skeleton className="h-4 w-16 rounded" />
          <Skeleton className="h-9 rounded-full" />
          <Skeleton className="h-4 w-28 rounded" />
          <Skeleton className="h-9 rounded-full" />
        </div>
      );
    }
    return (
      <>
        <div className="space-y-1.5">
          <Label>{words.ownerTitle}</Label>
          <Combobox
            ariaLabel={words.ownerTitle}
            options={places.map(({ value, label, icon, hint }) => ({
              value,
              label,
              icon,
              hint,
              keywords: [value],
            }))}
            value={place?.value ?? ''}
            onChange={(next) => {
              setOwner(next);
              setLookup(null);
            }}
            placeholder={`Select an account or ${words.owner}…`}
            searchPlaceholder={`Search ${words.owner}s…`}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="git-publish-name">{words.repositoryTitle} name</Label>
          <div className="flex items-center gap-2">
            <Input
              id="git-publish-name"
              value={repoName}
              onChange={(event) => {
                setRepoName(event.target.value);
                setLookup(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canLookUp) lookupMutation.mutate();
              }}
              placeholder="my-project"
              spellCheck={false}
            />
            <Button
              variant="soft"
              className="h-9"
              disabled={!canLookUp || lookupMutation.isPending}
              onClick={() => lookupMutation.mutate()}
            >
              {lookupMutation.isPending ? (
                <Spinner className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              Check
            </Button>
          </div>
          {nameProblem ? <p className="text-xs text-destructive">{nameProblem}</p> : null}
        </div>

        {repoExists && lookup?.repo ? (
          <div className="space-y-2 rounded-2xl bg-foreground/[0.03] p-3.5 ring-1 ring-inset ring-foreground/[0.08]">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <CircleCheck className="h-4 w-4 text-success" /> {lookup.repo.fullName} exists
              <Badge variant="outline">{lookup.repo.isPrivate ? 'Private' : 'Public'}</Badge>
            </p>
            <p className="text-xs text-muted-foreground">
              Origin will point at it and your current branch gets pushed. If it already has
              commits, git will refuse the push until you pull them first.
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void window.runova.shell.openExternal(lookup.repo?.htmlUrl ?? '')}
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open on {words.name}
            </Button>
          </div>
        ) : null}

        {repoMissing ? (
          <div className="space-y-3 rounded-2xl bg-foreground/[0.03] p-3.5 ring-1 ring-inset ring-foreground/[0.08]">
            <div className="space-y-0.5">
              <p className="flex items-center gap-2 text-sm font-medium">
                <Plus className="h-4 w-4 text-primary" />
                <span className="min-w-0 truncate">
                  {target.namespace}/{target.name} is free
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                It will be created for you, then connected and pushed.
              </p>
            </div>
            <HostCards
              label="Who can see it"
              value={shown}
              onChange={(value) => setVisibility(value as GitlabVisibility)}
              className={visible.length === 3 ? 'sm:grid-cols-1' : undefined}
              cards={visible.map((one) => ({
                value: one.value,
                title: one.title,
                icon: <span className="text-muted-foreground">{one.icon}</span>,
                detail: one.detail[kind],
              }))}
            />
            <div className="space-y-1.5">
              <Label htmlFor="git-publish-description">Description (optional)</Label>
              <Input
                id="git-publish-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What this project is"
              />
            </div>
          </div>
        ) : null}

        {repoExists || repoMissing ? (
          <label
            htmlFor="git-publish-ssh"
            className="flex cursor-pointer items-center gap-2 text-sm"
          >
            <Checkbox
              id="git-publish-ssh"
              checked={useSsh}
              onCheckedChange={(checked) => setUseSsh(checked === true)}
            />
            Connect over SSH instead of HTTPS
          </label>
        ) : null}
      </>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            {step === 'init' ? 'Set up git for this project' : 'Publish this project'}
          </DialogTitle>
          <DialogDescription>
            {step === 'init'
              ? 'Creates a repository in the project folder, then walks you through publishing it to GitHub or GitLab.'
              : 'Pick where it should live, then push your first commit.'}
          </DialogDescription>
        </DialogHeader>

        {/* The scroller clips its children, so a field's 3px focus ring needs room inside it. */}
        <OverflowScroll fill className="-mx-1 px-1 py-1">
          {step === 'init' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-border bg-muted/30 px-3 py-2">
                <p className="text-xs text-muted-foreground">Folder</p>
                <p className="truncate font-mono text-xs">{folderPath}</p>
              </div>
              <div className="space-y-1.5">
                <Label>Initial branch</Label>
                <Input
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="master"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={initialCommit}
                  onCheckedChange={(checked) => setInitialCommit(checked === true)}
                />
                Commit the files that are already in the folder
              </label>
              {initialCommit && (
                <div className="space-y-1.5">
                  <Label>Commit message</Label>
                  <Input
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    placeholder="Initial commit"
                  />
                </div>
              )}
            </div>
          )}

          {step === 'publish' && manualMode ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="git-publish-url">Remote URL</Label>
                <Input
                  id="git-publish-url"
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  placeholder="https://example.com/team/project.git"
                />
                <p className="text-xs text-muted-foreground">
                  Set as origin, then the current branch is pushed with -u.
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setManualMode(false)}>
                Back to your accounts
              </Button>
            </div>
          ) : null}

          {step === 'publish' && !manualMode ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <HostCards
                  label="Where this project lives"
                  cards={hostCards(account, connections)}
                  value={host}
                  onChange={choose}
                />
                <div className="flex flex-wrap items-center gap-1">
                  <Button variant="ghost" size="xs" onClick={() => openConnectGitlab()}>
                    <Plus /> Add a GitLab server
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setManualMode(true)}>
                    Use a remote URL instead
                  </Button>
                </div>
              </div>
              {publishForm()}
            </div>
          ) : null}

          {step === 'done' && (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm font-medium">
                <CircleCheck className="h-4 w-4 text-success" /> Pushed{' '}
                {pushedBranch.current ?? currentBranch ?? 'your branch'} to origin.
              </p>
              {finished?.url ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void window.runova.shell.openExternal(finished.url ?? '')}
                >
                  <ForgeIcon kind={finished.kind} className="h-3.5 w-3.5" /> Open the{' '}
                  {forgeWords(finished.kind).repository} on {forgeWords(finished.kind).name}
                </Button>
              ) : null}
            </div>
          )}
        </OverflowScroll>

        <DialogFooter>
          {step === 'init' && (
            <Button
              disabled={initMutation.isPending || !branch.trim()}
              onClick={() => initMutation.mutate()}
            >
              {initMutation.isPending ? (
                <Spinner className="h-4 w-4 animate-spin" />
              ) : (
                <GitBranch className="h-4 w-4" />
              )}
              Initialize repository
            </Button>
          )}
          {step === 'publish' && (
            <Button
              disabled={
                connectMutation.isPending ||
                (manualMode ? !manualUrl.trim() : !repoExists && !repoMissing)
              }
              onClick={() => connectMutation.mutate()}
            >
              {connectMutation.isPending ? (
                <Spinner className="h-4 w-4 animate-spin" />
              ) : (
                <CloudUpload className="h-4 w-4" />
              )}
              {repoMissing && !manualMode
                ? `Create ${words.repository} and push`
                : 'Connect and push'}
            </Button>
          )}
          {step === 'done' && (
            <Button onClick={() => onOpenChange(false)}>
              <Check className="h-4 w-4" /> Done
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
