import {
  ENVIRONMENT_KIND_LABELS,
  ENVIRONMENT_KINDS,
  type EnvironmentKind,
  type Project,
} from '@runova/core';
import type { EnvCredentialSummary, EnvFileSummary, ProjectEnvironment } from '@shared/apiTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  History,
  Key,
  Layers,
  Link,
  LinkOff,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from '@/components/icons';
import { Chip, GLASS_CARD, SectionCard, SectionCardBody } from '@/components/pageKit';
import { SectionEmptyState } from '@/components/projects/ProjectDetailChrome';
import { ServersVaultControls } from '@/components/remote/ServersVaultControls';
import { SshVaultUnlockDialog } from '@/components/remote/SshVaultUnlockDialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useProjectUiState } from '@/hooks/useProjectUiState';
import { queryKeys } from '@/lib/queryKeys';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { EnvCredentialDialog } from './EnvCredentialDialog';
import { EnvFileDialog } from './EnvFileDialog';
import { EnvFileHistoryDialog } from './EnvFileHistoryDialog';
import { EnvFileLinkStatus, linkedFilePath } from './EnvFileLinkStatus';
import { EnvironmentFormDialog } from './EnvironmentFormDialog';
import { EnvironmentKindBadge, EnvironmentKindDot, KIND_TONES } from './EnvironmentKindBadge';
import {
  EmptySlot,
  environmentSummary,
  IconAction,
  ROW_ACTION_BOX,
  RowTile,
  updatedLabel,
} from './environmentParts';
import { ImportEnvFilesDialog } from './ImportEnvFilesDialog';
import { ipcErrorMessage } from './ipcError';
import { LinkEnvFileDialog } from './LinkEnvFileDialog';
import { OtherFilesCard } from './OtherFilesCard';

/** How long a row stays lit after its linked file changed on disk. */
const LIVE_UPDATE_HIGHLIGHT_MS = 2400;

function fileDetails(file: EnvFileSummary): string {
  const parts = [
    `${file.keyCount} ${file.keyCount === 1 ? 'key' : 'keys'}`,
    file.origin === 'fileChanged'
      ? `updated from the file ${timeAgo(new Date(file.updatedAt).toISOString())}`
      : updatedLabel(file.updatedAt),
  ];
  if (file.versionCount > 0) {
    parts.push(`${file.versionCount} earlier ${file.versionCount === 1 ? 'version' : 'versions'}`);
  }
  return parts.join(' · ');
}

function AddEnvironmentMenu({
  onPick,
  size = 'sm',
}: {
  onPick: (kind: EnvironmentKind) => void;
  size?: 'sm' | 'default';
}): React.JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size}>
          <Plus className="h-3.5 w-3.5" /> Add environment <ChevronDown className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {ENVIRONMENT_KINDS.filter((kind) => kind !== 'custom').map((kind) => (
          <DropdownMenuItem key={kind} onSelect={() => onPick(kind)}>
            <EnvironmentKindDot kind={kind} /> {ENVIRONMENT_KIND_LABELS[kind]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('custom')}>Custom...</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What can be done with a linked file: read it, find it, point the link elsewhere, or drop it. */
function LinkedFileMenu({
  onOpen,
  onReveal,
  onOpenInEditor,
  onRelink,
  onUnlink,
}: {
  onOpen: () => void;
  onReveal: () => void;
  onOpenInEditor: () => void;
  onRelink: () => void;
  onUnlink: () => void;
}): React.JSX.Element {
  return (
    <DropdownMenu>
      <SimpleTooltip label="Linked file">
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" shape="pill" variant="ghost" aria-label="Linked file">
            <Link className="text-primary" />
          </Button>
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onOpen}>
          <FileText className="h-3.5 w-3.5" /> Open file
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onReveal}>
          <FolderOpen className="h-3.5 w-3.5" /> Show in folder
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenInEditor}>
          <ExternalLink className="h-3.5 w-3.5" /> Open in VS Code
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRelink}>
          <Link className="h-3.5 w-3.5" /> Link a different file
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onUnlink}>
          <LinkOff className="h-3.5 w-3.5" /> Unlink
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EnvironmentsTab({ project }: { project: Project }): React.JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useProjectUiState<string | null>(
    'environments.selectedId',
    null,
  );

  const [environmentDialog, setEnvironmentDialog] = useState<{
    open: boolean;
    initial?: ProjectEnvironment;
    kind?: EnvironmentKind;
  }>({ open: false });
  const [fileDialog, setFileDialog] = useState<{ open: boolean; file?: EnvFileSummary }>({
    open: false,
  });
  // By id, so the dialog sees the file as the latest list has it (after a restore, say).
  const [historyDialog, setHistoryDialog] = useState<{ open: boolean; fileId?: string }>({
    open: false,
  });
  const [credentialDialog, setCredentialDialog] = useState<{
    open: boolean;
    credential?: EnvCredentialSummary;
  }>({ open: false });
  // By id, like the history, so the dialog keeps its file across a refetch.
  const [linkDialog, setLinkDialog] = useState<{ open: boolean; fileId?: string }>({
    open: false,
  });
  const [importOpen, setImportOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockMode, setUnlockMode] = useState<'unlock' | 'set'>('unlock');
  const [afterUnlock, setAfterUnlock] = useState<(() => void) | null>(null);

  const environmentsQuery = useQuery({
    queryKey: queryKeys.projectEnvironments(project.id),
    queryFn: () => window.runova.environments.list(project.id),
  });
  const environments = environmentsQuery.data ?? [];
  const selected = environments.find((e) => e.id === selectedId) ?? environments[0];
  const historyFile = selected?.files.find((file) => file.id === historyDialog.fileId);
  const linkFile = selected?.files.find((file) => file.id === linkDialog.fileId);

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectEnvironments(project.id) });
  }

  // A linked file that changes on disk changes the saved copy without anyone clicking here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh only reads the project id
  useEffect(
    () =>
      window.runova.environments.onChanged(({ projectId }) => {
        if (projectId === project.id) refresh();
      }),
    [project.id],
  );

  // Rows updated from their file since the last list light up for a moment, so a change made in
  // another editor is noticed here. The first list lights nothing.
  const seenUpdates = useRef<Map<string, number> | null>(null);
  const [liveUpdated, setLiveUpdated] = useState<ReadonlySet<string>>(new Set());
  // One timer per lit row, kept apart from the list: a refetch in the meantime must not cut a
  // highlight short or leave it on for good.
  const highlightTimers = useRef(new Map<string, number>());
  useEffect(() => {
    if (!environmentsQuery.data) return;
    const files = environmentsQuery.data.flatMap((environment) => environment.files);
    const previous = seenUpdates.current;
    seenUpdates.current = new Map(files.map((file) => [file.id, file.updatedAt]));
    if (!previous) return;
    const fresh = files.filter(
      (file) =>
        file.origin === 'fileChanged' &&
        previous.has(file.id) &&
        (previous.get(file.id) ?? 0) < file.updatedAt,
    );
    for (const { id } of fresh) {
      window.clearTimeout(highlightTimers.current.get(id));
      highlightTimers.current.set(
        id,
        window.setTimeout(() => {
          highlightTimers.current.delete(id);
          setLiveUpdated((current) => new Set([...current].filter((one) => one !== id)));
        }, LIVE_UPDATE_HIGHLIGHT_MS),
      );
    }
    if (fresh.length > 0) {
      setLiveUpdated((current) => new Set([...current, ...fresh.map((file) => file.id)]));
    }
  }, [environmentsQuery.data]);
  useEffect(() => {
    const timers = highlightTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  /** Runs `action` now, or after the user unlocks the vault when a passkey is set and locked. */
  async function withVault(action: () => void): Promise<void> {
    const status = await window.runova.ssh.vaultStatus();
    if (status.hasPasskey && !status.unlocked) {
      setAfterUnlock(() => action);
      setUnlockMode('unlock');
      setUnlockOpen(true);
      return;
    }
    action();
  }

  function handleUnlocked(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.sshVaultStatus });
    afterUnlock?.();
    setAfterUnlock(null);
  }

  async function run(action: () => Promise<void>, fallback: string): Promise<void> {
    try {
      await action();
    } catch (error) {
      toast.error(ipcErrorMessage(error, fallback));
    }
  }

  async function removeEnvironment(environment: ProjectEnvironment): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete "${environment.name}"?`,
      description: `It holds: ${environmentSummary(environment).toLowerCase()}. All of it is deleted from Runova. Files in the project folder are not touched.`,
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.remove(environment.id);
      setSelectedId(null);
      refresh();
    }, 'Could not delete the environment.');
  }

  async function removeFile(environment: ProjectEnvironment, file: EnvFileSummary): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete ${file.fileName} from ${environment.name}?`,
      description: 'The copy saved in Runova is deleted. The project folder is not touched.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.removeFile(environment.id, file.id);
      refresh();
    }, 'Could not delete the file.');
  }

  async function removeCredential(
    environment: ProjectEnvironment,
    credential: EnvCredentialSummary,
  ): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete "${credential.label}"?`,
      description: 'The saved username, password and notes are deleted.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.removeCredential(environment.id, credential.id);
      refresh();
    }, 'Could not delete the credential.');
  }

  function copyFile(environment: ProjectEnvironment, file: EnvFileSummary): void {
    void withVault(() =>
      run(async () => {
        await window.runova.environments.copyFile(environment.id, file.id);
        toast.success(`${file.fileName} copied to the clipboard.`);
      }, 'Could not copy that file.'),
    );
  }

  function copySecret(environment: ProjectEnvironment, credential: EnvCredentialSummary): void {
    void withVault(() =>
      run(async () => {
        await window.runova.environments.copyCredentialSecret(environment.id, credential.id);
        toast.success('Password copied to the clipboard.');
      }, 'Could not copy the password.'),
    );
  }

  function unlinkFile(environment: ProjectEnvironment, file: EnvFileSummary): void {
    void run(async () => {
      await window.runova.environments.unlinkFile(environment.id, file.id);
      toast.success(`${file.fileName} no longer follows ${file.link?.path ?? 'its file'}.`);
      refresh();
    }, 'Could not unlink that file.');
  }

  /** Shows the linked file's contents in a file tab of the project's workspace. */
  function viewLinkedFile(path: string): void {
    const workspace = useWorkspaceStore.getState();
    workspace.openProject(project.id);
    workspace.openFile(project.id, linkedFilePath(project.folderPath, path), { pin: true });
    navigate(`/workspace/${project.id}`);
  }

  function openLinkedFile(path: string, how: 'reveal' | 'editor'): void {
    const absolute = linkedFilePath(project.folderPath, path);
    void run(
      () =>
        how === 'reveal'
          ? window.runova.explorer.revealInOs(project.id, absolute)
          : window.runova.shell.openInEditor(absolute),
      'Could not open that file.',
    );
  }

  function writeToFolder(environment: ProjectEnvironment, file: EnvFileSummary): void {
    void withVault(() =>
      run(async () => {
        let result = await window.runova.environments.writeToFolder(environment.id, file.id, false);
        if (result.status === 'exists') {
          const confirmed = await confirmDialog({
            title: `Replace ${file.fileName} in the project folder?`,
            description: `A ${file.fileName} already exists at ${result.path}. It will be overwritten with the copy saved for ${environment.name}.`,
            confirmLabel: 'Replace',
            variant: 'destructive',
          });
          if (!confirmed) return;
          result = await window.runova.environments.writeToFolder(environment.id, file.id, true);
        }
        toast.success(`Wrote ${file.fileName} to the project folder.`);
        if (result.notIgnored) {
          toast.warning(
            `${file.fileName} is not in .gitignore, so it could be committed. Add it before your next commit.`,
          );
        }
      }, 'Could not write that file.'),
    );
  }

  const addEnvFile = (
    <Button
      size="sm"
      variant="soft"
      onClick={() => void withVault(() => setFileDialog({ open: true }))}
    >
      <Plus /> Add env file
    </Button>
  );
  const addCredential = (
    <Button
      size="sm"
      variant="soft"
      onClick={() => void withVault(() => setCredentialDialog({ open: true }))}
    >
      <Plus /> Add credential
    </Button>
  );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <ServersVaultControls
        onRequestDialog={(mode) => {
          setUnlockMode(mode);
          setUnlockOpen(true);
        }}
      />
      <Button size="sm" variant="outline" onClick={() => void withVault(() => setImportOpen(true))}>
        <Download className="h-3.5 w-3.5" /> Import from folder
      </Button>
      <AddEnvironmentMenu
        onPick={(kind) => void withVault(() => setEnvironmentDialog({ open: true, kind }))}
      />
    </div>
  );

  return (
    // Laid out by the tab's own width, since the columns beside it take a share of the window that
    // depends on which of them are open.
    <div className="@container/env space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="max-w-2xl flex-1 basis-80 text-sm text-muted-foreground">
          Keep this project's env files, signing keys and logins for each stage in one place.
          Everything is stored encrypted on this computer, and can go into a password protected
          backup.
        </p>
        {environments.length > 0 && toolbar}
      </div>

      {environmentsQuery.isLoading && (
        <div className="flex flex-col gap-3 @4xl/env:flex-row">
          <Skeleton className="h-16 w-full @4xl/env:h-40 @4xl/env:w-60" />
          <div className="flex flex-1 flex-col gap-4">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        </div>
      )}

      {environmentsQuery.isError && (
        <p className="text-sm text-destructive">
          {ipcErrorMessage(environmentsQuery.error, 'Could not load environments.')}
        </p>
      )}

      {environmentsQuery.isSuccess && environments.length === 0 && (
        <SectionEmptyState
          icon={Key}
          title="No environments yet"
          description="Add production, staging or test, then save their .env files, keystores and credentials. Or pull in the .env files already in the project folder."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void withVault(() => setImportOpen(true))}
              >
                <Download className="h-3.5 w-3.5" /> Import from folder
              </Button>
              <AddEnvironmentMenu
                onPick={(kind) => void withVault(() => setEnvironmentDialog({ open: true, kind }))}
              />
            </div>
          }
        />
      )}

      {selected && (
        <div className="flex flex-col gap-3 @4xl/env:flex-row @4xl/env:items-start">
          <nav
            aria-label="Environments"
            className={cn(
              GLASS_CARD,
              'flex gap-1 overflow-x-auto p-1.5 @4xl/env:w-60 @4xl/env:shrink-0 @4xl/env:flex-col',
            )}
          >
            {environments.map((environment) => (
              <button
                key={environment.id}
                type="button"
                aria-current={environment.id === selected.id ? 'true' : undefined}
                onClick={() => setSelectedId(environment.id)}
                className={cn(
                  'flex min-w-44 shrink-0 cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  environment.id === selected.id
                    ? 'bg-primary/12 text-foreground'
                    : 'text-foreground/80 hover:bg-foreground/[0.05] hover:text-foreground',
                )}
              >
                <EnvironmentKindDot kind={environment.kind} className="mt-1.5" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{environment.name}</span>
                  <span className="block text-[11px] leading-snug text-muted-foreground">
                    {environmentSummary(environment)}
                  </span>
                </span>
              </button>
            ))}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className={cn(GLASS_CARD, 'flex flex-wrap items-center gap-3 px-4 py-3')}>
              <span
                aria-hidden
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                  KIND_TONES[selected.kind].badge,
                )}
              >
                <Layers className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h3 className="min-w-0 truncate text-base font-semibold leading-tight">
                    {selected.name}
                  </h3>
                  {/* An environment is named after its kind by default; once is enough then. */}
                  {selected.name.trim().toLowerCase() !==
                    ENVIRONMENT_KIND_LABELS[selected.kind].toLowerCase() && (
                    <EnvironmentKindBadge kind={selected.kind} />
                  )}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {environmentSummary(selected)} · {updatedLabel(selected.updatedAt)}
                </p>
              </div>
              <div className="flex items-center">
                <IconAction
                  label="Rename or change the kind"
                  onClick={() => setEnvironmentDialog({ open: true, initial: selected })}
                >
                  <Pencil />
                </IconAction>
                <IconAction
                  label="Delete this environment"
                  onClick={() => void removeEnvironment(selected)}
                >
                  <Trash2 />
                </IconAction>
              </div>
            </div>

            <SectionCard
              flush
              aria-label="Env files"
              className="overflow-hidden"
              icon={<FileText />}
              title="Env files"
              extra={selected.files.length > 0 ? <Chip>{selected.files.length}</Chip> : undefined}
              description="Saved copies you can write back to the folder, link to a project file so they follow its changes, or pick for a deploy."
              actions={selected.files.length > 0 ? addEnvFile : undefined}
            >
              {selected.files.length === 0 ? (
                <SectionCardBody>
                  <EmptySlot
                    text="No env files saved yet. Paste one in, or use Import from folder for the ones already in the project."
                    action={addEnvFile}
                  />
                </SectionCardBody>
              ) : (
                <ul className="settings-rows">
                  {selected.files.map((file) => (
                    <li
                      key={file.id}
                      className={cn(
                        'flex items-center gap-3 px-4 py-2.5',
                        // Lights up at once, then fades back slowly.
                        liveUpdated.has(file.id)
                          ? 'bg-primary/15 ring-1 ring-inset ring-primary/60'
                          : 'transition-colors duration-1000 motion-reduce:transition-none',
                      )}
                    >
                      <RowTile icon={FileText} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-sm">{file.fileName}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {fileDetails(file)}
                        </p>
                        {file.link && (
                          <EnvFileLinkStatus
                            link={file.link}
                            absolutePath={linkedFilePath(project.folderPath, file.link.path)}
                            onUnlock={() => {
                              setUnlockMode('unlock');
                              setUnlockOpen(true);
                            }}
                            onConfirm={() =>
                              void withVault(() => setLinkDialog({ open: true, fileId: file.id }))
                            }
                          />
                        )}
                      </div>
                      <div className="flex shrink-0 items-center">
                        <IconAction
                          label="Edit"
                          onClick={() => void withVault(() => setFileDialog({ open: true, file }))}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction
                          label="History"
                          onClick={() =>
                            void withVault(() => setHistoryDialog({ open: true, fileId: file.id }))
                          }
                        >
                          <History className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction label="Copy contents" onClick={() => copyFile(selected, file)}>
                          <Copy className="h-3.5 w-3.5" />
                        </IconAction>
                        {file.link ? (
                          <>
                            <LinkedFileMenu
                              onOpen={() => viewLinkedFile(file.link?.path ?? '')}
                              onReveal={() => openLinkedFile(file.link?.path ?? '', 'reveal')}
                              onOpenInEditor={() => openLinkedFile(file.link?.path ?? '', 'editor')}
                              onRelink={() =>
                                void withVault(() => setLinkDialog({ open: true, fileId: file.id }))
                              }
                              onUnlink={() => unlinkFile(selected, file)}
                            />
                            {/* Holds the folder write's place, so every row's buttons line up. */}
                            <span aria-hidden className={ROW_ACTION_BOX} />
                          </>
                        ) : (
                          <>
                            <IconAction
                              label="Link to a project file"
                              onClick={() =>
                                void withVault(() => setLinkDialog({ open: true, fileId: file.id }))
                              }
                            >
                              <Link className="h-3.5 w-3.5" />
                            </IconAction>
                            <IconAction
                              label={`Write ${file.fileName} to the project folder`}
                              onClick={() => writeToFolder(selected, file)}
                            >
                              <Upload className="h-3.5 w-3.5" />
                            </IconAction>
                          </>
                        )}
                        <IconAction label="Delete" onClick={() => void removeFile(selected, file)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconAction>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            {/* By environment, so a drag left hanging over one doesn't light up the next. */}
            <OtherFilesCard
              key={selected.id}
              environment={selected}
              onChanged={refresh}
              withVault={withVault}
              run={run}
            />

            <SectionCard
              flush
              aria-label="Credentials"
              className="overflow-hidden"
              icon={<Key />}
              title="Credentials"
              extra={
                selected.credentials.length > 0 ? (
                  <Chip>{selected.credentials.length}</Chip>
                ) : undefined
              }
              description="Databases, dashboards, servers and other logins for this stage."
              actions={selected.credentials.length > 0 ? addCredential : undefined}
            >
              {selected.credentials.length === 0 ? (
                <SectionCardBody>
                  <EmptySlot
                    text="No credentials saved yet. Keep a username, a password or token, and notes for each one."
                    action={addCredential}
                  />
                </SectionCardBody>
              ) : (
                <ul className="settings-rows">
                  {selected.credentials.map((credential) => (
                    <li key={credential.id} className="flex items-center gap-3 px-4 py-2.5">
                      <RowTile icon={Key} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{credential.label}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {[credential.username, credential.url].filter(Boolean).join(' · ') ||
                            updatedLabel(credential.updatedAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center">
                        {credential.url && /^https?:\/\//i.test(credential.url) && (
                          <IconAction
                            label="Open the URL"
                            onClick={() => void window.runova.shell.openExternal(credential.url)}
                          >
                            <Link className="h-3.5 w-3.5" />
                          </IconAction>
                        )}
                        <IconAction
                          label={credential.hasSecret ? 'Copy password' : 'No password saved'}
                          disabled={!credential.hasSecret}
                          onClick={() => copySecret(selected, credential)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction
                          label="Edit"
                          onClick={() =>
                            void withVault(() => setCredentialDialog({ open: true, credential }))
                          }
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction
                          label="Delete"
                          onClick={() => void removeCredential(selected, credential)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconAction>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      <EnvironmentFormDialog
        open={environmentDialog.open}
        onOpenChange={(open) => setEnvironmentDialog((current) => ({ ...current, open }))}
        projectId={project.id}
        initial={environmentDialog.initial}
        initialKind={environmentDialog.kind}
        onSaved={(environment) => {
          setSelectedId(environment.id);
          refresh();
        }}
      />
      {selected && (
        <>
          <EnvFileDialog
            open={fileDialog.open}
            onOpenChange={(open) => setFileDialog((current) => ({ ...current, open }))}
            environment={selected}
            file={fileDialog.file}
            onSaved={refresh}
          />
          {historyFile && (
            <EnvFileHistoryDialog
              open={historyDialog.open}
              onOpenChange={(open) => setHistoryDialog((current) => ({ ...current, open }))}
              environment={selected}
              file={historyFile}
              onRestored={refresh}
            />
          )}
          {linkFile && (
            <LinkEnvFileDialog
              open={linkDialog.open}
              onOpenChange={(open) => setLinkDialog((current) => ({ ...current, open }))}
              projectId={project.id}
              environment={selected}
              file={linkFile}
              onLinked={refresh}
            />
          )}
          <EnvCredentialDialog
            open={credentialDialog.open}
            onOpenChange={(open) => setCredentialDialog((current) => ({ ...current, open }))}
            environment={selected}
            initial={credentialDialog.credential}
            onSaved={refresh}
          />
        </>
      )}
      <ImportEnvFilesDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        projectId={project.id}
        environments={environments}
        onImported={refresh}
      />
      <SshVaultUnlockDialog
        open={unlockOpen}
        onOpenChange={(open) => {
          setUnlockOpen(open);
          if (!open) setAfterUnlock(null);
        }}
        mode={unlockMode}
        onUnlocked={handleUnlocked}
      />
    </div>
  );
}
